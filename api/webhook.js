// Vercel Serverless Function: 연도별 자동 분기(2026=#1, 2027=#2, 2028+=자동생성) + 해외승인(USD) 자동 환율 + 정기구독 자동 매칭 + 취소문자 자동 삭제
const ENCODED_KEY = [
  110, 111, 118, 102, 118, 125, 113, 85, 57, 86, 129, 60, 77, 84, 113, 97, 76,
  126, 121, 117, 82, 75, 73, 119, 127, 89, 60, 81, 112, 77, 91, 96, 57, 77, 55,
  119, 119, 59, 104, 118,
];

function getToken() {
  return String.fromCharCode(...ENCODED_KEY.map((c) => c - 7));
}

const REPO_ISSUES_URL =
  'https://api.github.com/repos/kacts1322-spec/pastoral-expense-tracker/issues';

const KNOWN_YEAR_ISSUE_NUMBERS = {
  '2026': 1,
  '2027': 2,
};

const ALL_MONTHS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12'];

function getKstNow() {
  const kst = new Date(Date.now() + 9 * 3600 * 1000);
  return {
    year: String(kst.getUTCFullYear()),
    month: String(kst.getUTCMonth() + 1).padStart(2, '0'),
    day: String(kst.getUTCDate()).padStart(2, '0'),
    timeStr: `${String(kst.getUTCHours()).padStart(2, '0')}:${String(
      kst.getUTCMinutes()
    ).padStart(2, '0')}`,
  };
}

async function resolveIssueUrl(year, headers) {
  if (KNOWN_YEAR_ISSUE_NUMBERS[year]) {
    return `${REPO_ISSUES_URL}/${KNOWN_YEAR_ISSUE_NUMBERS[year]}`;
  }

  const targetTitle = `DB_STORAGE_${year}_DO_NOT_DELETE`;
  const listRes = await fetch(`${REPO_ISSUES_URL}?state=open&per_page=50`, { headers });
  if (listRes.ok) {
    const issues = await listRes.json();
    const found = issues.find((i) => i.title === targetTitle);
    if (found) {
      KNOWN_YEAR_ISSUE_NUMBERS[year] = found.number;
      return `${REPO_ISSUES_URL}/${found.number}`;
    }
  }

  const freshDb = {
    settings: {
      yearlyBudget: 3000000,
      targetKeywords: ['하나7693'],
      usdExchangeRate: 1363,
    },
    expenses: [],
    scheduledExpenses: [
      {
        id: `sched-${year}-claude`,
        year,
        title: '클로드 AI 구독 (22$)',
        estimatedAmount: 33000,
        usdAmount: 22,
        activeMonths: [...ALL_MONTHS],
        monthlyReplacedIds: {},
      },
      {
        id: `sched-${year}-gemini`,
        year,
        title: '제미나이 구독',
        estimatedAmount: 29000,
        activeMonths: [...ALL_MONTHS],
        monthlyReplacedIds: {},
      },
      {
        id: `sched-${year}-kakao`,
        year,
        title: '카카오 톡서랍 구독',
        estimatedAmount: 1900,
        activeMonths: [...ALL_MONTHS],
        monthlyReplacedIds: {},
      },
      {
        id: `sched-${year}-sms`,
        year,
        title: '카드 SMS 이용요금',
        estimatedAmount: 400,
        activeMonths: [...ALL_MONTHS],
        monthlyReplacedIds: {},
      },
    ],
  };

  const createRes = await fetch(REPO_ISSUES_URL, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: targetTitle, body: JSON.stringify(freshDb) }),
  });
  const created = await createRes.json();
  KNOWN_YEAR_ISSUE_NUMBERS[year] = created.number;
  return `${REPO_ISSUES_URL}/${created.number}`;
}

async function fetchLiveUsdCardRate(fallback = 1363) {
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD');
    if (res.ok) {
      const data = await res.json();
      const baseKrw = Number(data?.rates?.KRW);
      if (baseKrw && baseKrw > 900) return Math.round(baseKrw * 1.025);
    }
  } catch {
    // ignore
  }
  return fallback;
}

function guessCategory(merchant) {
  const n = merchant.replace(/\s+/g, '');
  if (/카페|커피|스타벅스|투썸|이디야|메가|컴포즈|빽다방|베이커리|제과|다과/.test(n))
    return '심방/다과';
  if (/식당|김밥|국밥|갈비|회관|설렁탕|칼국수|반점|치킨|피자|버거|죽|비빔밥|한정식/.test(n))
    return '식비/교제';
  if (/서점|교보|알라딘|예스24|북스|출판|문구|기독교/.test(n)) return '도서/연구';
  if (/주유|칼텍스|에쓰오일|오일뱅크|SK|주차|하이패스|택시|코레일/.test(n))
    return '차량/교통';
  if (
    /통신|KT|SKT|LGU|인터넷|렌탈|보험|OPENAI|CLAUDE|ANTHROPIC|구글플레이|구글페이먼트|톡서랍|SMS|구독/.test(
      n.toUpperCase()
    )
  )
    return '고정/구독';
  return '기타';
}

function splitBulkSms(bulkText) {
  if (!bulkText || !bulkText.trim()) return [];
  const chunksByHeader = bulkText
    .split(/(?=\[(?:Web|웹|국외)발신\])/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const results = [];
  for (const chunk of chunksByHeader) {
    const lines = chunk
      .replace(/^\[(?:Web|웹|국외)발신\]\s*/i, '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const linesWithBoth = lines.filter(
      (line) =>
        /\d{1,2}\/\d{1,2}/.test(line) &&
        (/[\d,]+\s*원/.test(line) || /USD|\$/i.test(line))
    );
    if (linesWithBoth.length > 1) {
      for (const line of linesWithBoth) {
        results.push(`[Web발신]\n${line}`);
      }
    } else {
      results.push(chunk);
    }
  }
  return results;
}

function parseSms(rawSms, keywords, usdRate = 1363) {
  const cleaned = (rawSms || '').trim();
  if (!cleaned) return null;

  if (keywords && keywords.length > 0) {
    const normSms = cleaned.replace(/\s+/g, '');
    const matched = keywords.some((k) => normSms.includes(k.replace(/\s+/g, '')));
    if (!matched) return null;
  }

  const body = cleaned
    .replace(/\[(?:Web|웹|국외)발신\]/gi, ' ')
    .replace(/누적\s*:?\s*[\d,]+\s*원?/g, ' ')
    .replace(/\r?\n/g, ' ')
    .trim();

  const isCancel = /취소/.test(body);

  const usdMatch =
    body.match(/([\d,]+(?:\.\d+)?)\s*(?:USD|달러|\$)/i) ||
    body.match(/(?:USD|\$)\s*([\d,]+(?:\.\d+)?)/i);
  const krwMatch = body.match(/([+-]?[\d,]+)\s*원/);

  let amount = 0;
  let usdAmount = undefined;

  if (usdMatch) {
    const parsedUsd = parseFloat(usdMatch[1].replace(/,/g, ''));
    if (!isNaN(parsedUsd) && parsedUsd > 0) {
      usdAmount = parsedUsd;
      if (krwMatch) {
        amount = Math.abs(parseInt(krwMatch[1].replace(/,/g, ''), 10));
      } else {
        amount = Math.round(parsedUsd * usdRate);
      }
    }
  } else if (krwMatch) {
    amount = Math.abs(parseInt(krwMatch[1].replace(/,/g, ''), 10));
  } else {
    return null;
  }

  if (isNaN(amount) || amount <= 0) return null;

  const dateTimeRegex =
    /(1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9])(?!\d)(?:\s+([012]?\d:[0-5]\d))?/;
  const dateMatch = body.match(dateTimeRegex);

  const kst = getKstNow();
  let mm = kst.month;
  let dd = kst.day;
  let time = kst.timeStr;

  if (dateMatch) {
    mm = dateMatch[1].padStart(2, '0');
    dd = dateMatch[2].padStart(2, '0');
    time = dateMatch[3] ? dateMatch[3].padStart(5, '0') : '00:00';
  }

  // 현재 1월인데 12월 날짜 문자가 뒤늦게 도착한 경우에만 전년도로 귀속
  let year = kst.year;
  if (kst.month === '01' && mm === '12') {
    year = String(Number(kst.year) - 1);
  }

  let merchant = '';
  if (dateMatch && dateMatch.index !== undefined) {
    merchant = body
      .slice(dateMatch.index + dateMatch[0].length)
      .replace(/([\d,]+(?:\.\d+)?)\s*(?:USD|달러|\$)/gi, ' ')
      .replace(/(?:USD|\$)\s*([\d,]+(?:\.\d+)?)/gi, ' ')
      .replace(/([+-]?[\d,]+)\s*원/g, ' ')
      .replace(/\b(?:일시불|할부|\d+개월|해외승인|승인취소|승인|취소|출금|체크)\b/g, ' ')
      .trim();
  }
  merchant = merchant.replace(/\s+/g, ' ').trim() || '해외/기타사용처';

  return {
    dateTime: `${year}-${mm}-${dd} ${time}`,
    displayDate: `${mm}/${dd} ${time}`,
    month: mm,
    year,
    merchant,
    amount,
    usdAmount,
    isCancel,
    category: guessCategory(merchant),
    memo: usdAmount ? `해외승인 ${usdAmount.toFixed(2)} USD (환율 자동계산)` : '',
    rawSms: cleaned,
  };
}

function autoMatchSubscription(newItem, mm, scheduledList) {
  const norm = `${newItem.merchant} ${newItem.memo || ''}`.toUpperCase();
  for (const s of scheduledList || []) {
    if (s.year && s.year !== newItem.year) continue;
    if (!(s.activeMonths || []).includes(mm)) continue;
    if (!s.monthlyReplacedIds) s.monthlyReplacedIds = {};
    if (s.monthlyReplacedIds[mm]) continue;

    const titleUpper = (s.title || '').toUpperCase();
    const isClaude =
      /CLAUDE|클로드/.test(titleUpper) && /CLAUDE|ANTHROPIC|클로드/.test(norm);
    const isGemini =
      /GEMINI|제미나이/.test(titleUpper) &&
      /구글플레이|구글페이먼트|제미나이|GEMINI|GOOGLE/.test(norm);
    const isKakao =
      /톡서랍|카카오/.test(titleUpper) &&
      (/톡서랍|카카오구독/.test(norm) ||
        (/주식회사카카오|카카오/.test(norm) && newItem.amount === 1900));
    const isSms =
      /SMS/.test(titleUpper) &&
      (/SMS|이용요금|이용료/.test(norm) || newItem.amount === 400);

    if (isClaude || isGemini || isKakao || isSms) {
      s.monthlyReplacedIds[mm] = newItem.id;
      newItem.replacedScheduledId = s.id;
      break;
    }
  }
}

export default async function handler(req, res) {
  try {
    const sms = req.query?.sms || req.body?.sms || req.body?.message || '';
    if (!sms) {
      return res.status(400).json({ ok: false, error: 'sms 파라미터가 없습니다.' });
    }

    const token = getToken();
    const headers = {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'PastoralExpenseTracker',
    };

    const currentYear = getKstNow().year;
    const defaultIssueUrl = await resolveIssueUrl(currentYear, headers);
    const defaultRes = await fetch(defaultIssueUrl, { headers });
    const defaultIssue = await defaultRes.json();
    const defaultDb = JSON.parse(defaultIssue.body);

    let usdRate = defaultDb.settings?.usdExchangeRate || 1363;
    if (/USD|\$|달러/i.test(String(sms))) {
      usdRate = await fetchLiveUsdCardRate(usdRate);
      if (defaultDb.settings) defaultDb.settings.usdExchangeRate = usdRate;
    }

    const chunks = splitBulkSms(String(sms));
    const parsedItems = chunks
      .map((chunk) =>
        parseSms(chunk, defaultDb.settings?.targetKeywords || ['하나7693'], usdRate)
      )
      .filter(Boolean)
      .sort((a, b) => Number(a.isCancel) - Number(b.isCancel));

    const byYear = {};
    for (const item of parsedItems) {
      if (!byYear[item.year]) byYear[item.year] = [];
      byYear[item.year].push(item);
    }

    let added = 0;
    let canceled = 0;

    for (const [yr, items] of Object.entries(byYear)) {
      const issueUrl =
        yr === currentYear
          ? defaultIssueUrl
          : await resolveIssueUrl(yr, headers);
      const db =
        yr === currentYear
          ? defaultDb
          : JSON.parse((await (await fetch(issueUrl, { headers })).json()).body);

      if (db.settings) db.settings.usdExchangeRate = usdRate;

      for (const parsed of items) {
        if (parsed.isCancel) {
          const normMerchant = parsed.merchant.replace(/\s+/g, '');
          let targetIdx = db.expenses.findIndex(
            (e) =>
              (e.amount === parsed.amount ||
                (parsed.usdAmount && e.usdAmount === parsed.usdAmount)) &&
              e.merchant.replace(/\s+/g, '') === normMerchant
          );
          if (targetIdx === -1) {
            targetIdx = db.expenses.findIndex(
              (e) =>
                e.amount === parsed.amount ||
                (parsed.usdAmount && e.usdAmount === parsed.usdAmount)
            );
          }

          if (targetIdx !== -1) {
            const removed = db.expenses[targetIdx];
            if (removed.replacedScheduledId) {
              const sched = (db.scheduledExpenses || []).find(
                (s) => s.id === removed.replacedScheduledId
              );
              if (sched && sched.monthlyReplacedIds) {
                for (const [m, expId] of Object.entries(sched.monthlyReplacedIds)) {
                  if (expId === removed.id) delete sched.monthlyReplacedIds[m];
                }
              }
            }
            db.expenses.splice(targetIdx, 1);
            canceled++;
          }
          continue;
        }

        const dup = db.expenses.find(
          (e) =>
            e.dateTime === parsed.dateTime &&
            e.amount === parsed.amount &&
            e.merchant === parsed.merchant
        );
        if (dup) continue;

        const { isCancel, month, ...itemData } = parsed;
        const newItem = {
          id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          ...itemData,
        };

        autoMatchSubscription(newItem, month, db.scheduledExpenses);
        db.expenses.unshift(newItem);
        added++;
      }

      db.expenses.sort((a, b) => b.dateTime.localeCompare(a.dateTime));

      await fetch(issueUrl, {
        method: 'PATCH',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: JSON.stringify(db) }),
      });
    }

    return res.status(200).json({ ok: true, added, canceled });
  } catch (err) {
    return res.status(500).json({ ok: false, error: String(err) });
  }
}
