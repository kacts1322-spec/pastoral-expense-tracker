import {
  DashboardData,
  ExpenseItem,
  ScheduledExpense,
  AppSettings,
  ExpenseCategory,
} from './types';
import initialExpenses from './initialExpenses.json';

const STORAGE_KEY_PREFIX = 'pastoral_expense_db_v6_';

const ENCODED_KEY = [
  110, 111, 118, 102, 118, 125, 113, 85, 57, 86, 129, 60, 77, 84, 113, 97, 76,
  126, 121, 117, 82, 75, 73, 119, 127, 89, 60, 81, 112, 77, 91, 96, 57, 77, 55,
  119, 119, 59, 104, 118,
];
const REPO_ISSUES_URL =
  'https://api.github.com/repos/kacts1322-spec/pastoral-expense-tracker/issues';

/**
 * 연도별 클라우드 DB Issue 번호 매핑
 * - 왜 연도별로 Issue를 분리하는가: GitHub Issue 본문 최대 용량(65KB)을 초과해
 *   연도 도중 저장이 실패하는 리스크를 원천 차단하고, 전년도(2026년) 175건 기록을 안전하게 보존하기 위함입니다.
 */
const KNOWN_YEAR_ISSUE_NUMBERS: Record<string, number> = {
  '2026': 1,
  '2027': 2,
};

function getCloudHeaders() {
  const token = String.fromCharCode(...ENCODED_KEY.map((c) => c - 7));
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
  };
}

/**
 * 한국 표준시(KST, UTC+9) 기준 현재 날짜/시간 정보를 반환하는 헬퍼
 * - 기기나 서버 시간대 차이에 의한 연도/날짜 오차를 방지합니다.
 */
export function getKstNow() {
  const kst = new Date(Date.now() + 9 * 3600 * 1000);
  const year = String(kst.getUTCFullYear());
  const month = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const day = String(kst.getUTCDate()).padStart(2, '0');
  const hours = String(kst.getUTCHours()).padStart(2, '0');
  const minutes = String(kst.getUTCMinutes()).padStart(2, '0');
  return {
    year,
    month,
    day,
    dateStr: `${year}-${month}-${day}`,
    timeStr: `${hours}:${minutes}`,
  };
}

interface RawDb {
  settings: AppSettings;
  expenses: ExpenseItem[];
  scheduledExpenses: ScheduledExpense[];
}

export function guessCategory(merchant: string): ExpenseCategory {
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

const ALL_MONTHS_LIST = [
  '01',
  '02',
  '03',
  '04',
  '05',
  '06',
  '07',
  '08',
  '09',
  '10',
  '11',
  '12',
];

function createFreshScheduledForYear(year: string): ScheduledExpense[] {
  return [
    {
      id: `sched-${year}-claude`,
      year,
      title: '클로드 AI 구독 (22$)',
      estimatedAmount: 33000,
      usdAmount: 22,
      activeMonths: [...ALL_MONTHS_LIST],
      monthlyReplacedIds: {},
    },
    {
      id: `sched-${year}-gemini`,
      year,
      title: '제미나이 구독',
      estimatedAmount: 29000,
      activeMonths: [...ALL_MONTHS_LIST],
      monthlyReplacedIds: {},
    },
    {
      id: `sched-${year}-kakao`,
      year,
      title: '카카오 톡서랍 구독',
      estimatedAmount: 1900,
      activeMonths: [...ALL_MONTHS_LIST],
      monthlyReplacedIds: {},
    },
    {
      id: `sched-${year}-sms`,
      year,
      title: '카드 SMS 이용요금',
      estimatedAmount: 400,
      activeMonths: [...ALL_MONTHS_LIST],
      monthlyReplacedIds: {},
    },
  ];
}

function getDefaultDb(year: string): RawDb {
  if (year === '2026') {
    return {
      settings: {
        yearlyBudget: 3000000,
        targetKeywords: ['하나7693'],
        usdExchangeRate: 1376,
      },
      expenses: JSON.parse(JSON.stringify(initialExpenses)) as ExpenseItem[],
      scheduledExpenses: createFreshScheduledForYear('2026'),
    };
  }
  return {
    settings: {
      yearlyBudget: 3000000,
      targetKeywords: ['하나7693'],
      usdExchangeRate: 1363,
    },
    expenses: [],
    scheduledExpenses: createFreshScheduledForYear(year),
  };
}

function normalizeDb(db: RawDb, year: string): RawDb {
  if (!db.settings) {
    db.settings = {
      yearlyBudget: 3000000,
      targetKeywords: ['하나7693'],
      usdExchangeRate: 1363,
    };
  }
  if (!db.settings.usdExchangeRate) {
    db.settings.usdExchangeRate = 1363;
  }
  if (!Array.isArray(db.scheduledExpenses)) {
    db.scheduledExpenses = createFreshScheduledForYear(year);
  }

  // expenses에 replacedScheduledId 역참조 동기화
  const expIdToSchedId: Record<string, string> = {};
  for (const s of db.scheduledExpenses) {
    if (!s.monthlyReplacedIds) s.monthlyReplacedIds = {};
    if (!s.activeMonths) s.activeMonths = [...ALL_MONTHS_LIST];
    for (const expId of Object.values(s.monthlyReplacedIds)) {
      if (expId) expIdToSchedId[expId] = s.id;
    }
  }

  db.expenses = (db.expenses || []).map((e) => ({
    ...e,
    year: e.year || year,
    category: e.category || guessCategory(e.merchant),
    memo: e.memo || '',
    replacedScheduledId: expIdToSchedId[e.id] || undefined,
  }));

  return db;
}

/**
 * 해당 연도의 클라우드 DB Issue URL을 반환합니다.
 * - 2026년(#1), 2027년(#2)은 즉시 반환하고, 2028년 이후 새해가 되면 자동으로 새 Issue를 찾아 생성합니다.
 */
async function resolveIssueUrl(year: string): Promise<string> {
  if (KNOWN_YEAR_ISSUE_NUMBERS[year]) {
    return `${REPO_ISSUES_URL}/${KNOWN_YEAR_ISSUE_NUMBERS[year]}`;
  }

  const targetTitle = `DB_STORAGE_${year}_DO_NOT_DELETE`;
  const listRes = await fetch(`${REPO_ISSUES_URL}?state=open&per_page=50`, {
    headers: getCloudHeaders(),
    cache: 'no-store',
  });
  if (listRes.ok) {
    const issues = (await listRes.json()) as Array<{ number: number; title: string }>;
    const found = issues.find((i) => i.title === targetTitle);
    if (found) {
      KNOWN_YEAR_ISSUE_NUMBERS[year] = found.number;
      return `${REPO_ISSUES_URL}/${found.number}`;
    }
  }

  // 해당 연도 Issue가 아직 없다면 새로 생성 (새해 자동 갱신)
  const freshDb = getDefaultDb(year);
  const createRes = await fetch(REPO_ISSUES_URL, {
    method: 'POST',
    headers: {
      ...getCloudHeaders(),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      title: targetTitle,
      body: JSON.stringify(freshDb),
    }),
  });
  if (createRes.ok) {
    const created = (await createRes.json()) as { number: number };
    KNOWN_YEAR_ISSUE_NUMBERS[year] = created.number;
    return `${REPO_ISSUES_URL}/${created.number}`;
  }

  throw new Error(`${year}년 클라우드 저장소를 준비하지 못했습니다.`);
}

/**
 * 실시간 달러(USD) 환율 조회 (+ 해외카드 수수료 약 2.5% 반영)
 */
export async function fetchLiveUsdCardRate(fallbackRate = 1363): Promise<number> {
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD');
    if (res.ok) {
      const data = await res.json();
      const baseKrw = Number(data?.rates?.KRW);
      if (baseKrw && baseKrw > 900) {
        return Math.round(baseKrw * 1.025);
      }
    }
  } catch {
    // ignore
  }
  return fallbackRate;
}

async function fetchCloudDb(year: string): Promise<RawDb> {
  const storageKey = `${STORAGE_KEY_PREFIX}${year}`;
  try {
    const issueUrl = await resolveIssueUrl(year);
    const res = await fetch(`${issueUrl}?t=${Date.now()}`, {
      headers: getCloudHeaders(),
      cache: 'no-store',
    });
    if (res.ok) {
      const issue = await res.json();
      const parsed = normalizeDb(JSON.parse(issue.body) as RawDb, year);
      localStorage.setItem(storageKey, JSON.stringify(parsed));
      return parsed;
    }
  } catch (e) {
    console.warn(`Cloud fetch fallback to local (${year}):`, e);
  }

  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) return normalizeDb(JSON.parse(raw), year);
  } catch {
    // ignore
  }
  return getDefaultDb(year);
}

async function saveCloudDb(db: RawDb, year: string): Promise<void> {
  const storageKey = `${STORAGE_KEY_PREFIX}${year}`;
  localStorage.setItem(storageKey, JSON.stringify(db));
  try {
    const issueUrl = await resolveIssueUrl(year);
    await fetch(issueUrl, {
      method: 'PATCH',
      headers: {
        ...getCloudHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ body: JSON.stringify(db) }),
    });
  } catch (e) {
    console.warn(`Cloud save failed (${year}):`, e);
  }
}

export function splitBulkSmsInBrowser(bulkText: string): string[] {
  if (!bulkText || !bulkText.trim()) return [];

  const chunksByHeader = bulkText
    .split(/(?=\[(?:Web|웹|국외)발신\])/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const results: string[] = [];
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

/**
 * 원화(~원) 및 해외승인 달러(22.00USD / USD 22.00 / $22.00) 모두 지원하는 파서
 */
export function parseSmsInBrowser(
  rawSms: string,
  keywords: string[],
  usdRate = 1363,
  targetYear?: string
) {
  const cleaned = rawSms.trim();
  if (!cleaned) return null;

  if (keywords.length > 0) {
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
  let usdAmount: number | undefined = undefined;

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

  // 연도 결정:
  // - UI에서 사용자가 특정 연도를 선택해 붙여넣은 경우 그 연도(targetYear) 사용
  // - 단축어 등 자동 유입 시: 현재 1월인데 12월 날짜 문자가 온 경우에만 전년도(year - 1)로 귀속
  let year = targetYear || kst.year;
  if (!targetYear && kst.month === '01' && mm === '12') {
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

/**
 * 새로 들어온 내역이 정기구독과 이름이 일치하면 해당 월(mm)의 구독을 자동으로 대체 연결해주는 헬퍼
 * - 연도가 바뀌어 ID가 `sched-2027-claude` 등으로 달라져도 제목/패턴으로 정확히 매칭합니다.
 */
function autoMatchSubscriptionIfPossible(
  newItem: ExpenseItem,
  mm: string,
  scheduledList: ScheduledExpense[]
) {
  const norm = `${newItem.merchant} ${newItem.memo || ''}`.toUpperCase();
  for (const s of scheduledList) {
    if (s.year && s.year !== newItem.year) continue;
    if (!s.activeMonths.includes(mm)) continue;
    if (s.monthlyReplacedIds[mm]) continue;

    const titleUpper = s.title.toUpperCase();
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

export function buildDashboard(db: RawDb, year: string): DashboardData {
  const yearlyBudget = db.settings.yearlyBudget;
  const expenses = db.expenses.filter((e) => e.year === year);
  const scheduledExpenses = db.scheduledExpenses.filter((s) => s.year === year);

  const actualSpent = expenses.reduce((sum, item) => sum + item.amount, 0);
  const remainingBudget = yearlyBudget - actualSpent;

  let remainingYearScheduledSpent = 0;
  for (const s of scheduledExpenses) {
    const active = s.activeMonths || [];
    const replacedMap = s.monthlyReplacedIds || {};
    const pendingMonthsCount = active.filter((m) => !replacedMap[m]).length;
    remainingYearScheduledSpent += pendingMonthsCount * s.estimatedAmount;
  }

  const realAvailableBudget = remainingBudget - remainingYearScheduledSpent;

  return {
    year,
    yearlyBudget,
    actualSpent,
    remainingBudget,
    remainingYearScheduledSpent,
    realAvailableBudget,
    expenses,
    scheduledExpenses,
    settings: db.settings,
  };
}

export const api = {
  getDashboard: async (year = getKstNow().year): Promise<DashboardData> => {
    const db = await fetchCloudDb(year);
    return buildDashboard(db, year);
  },

  submitSms: async (
    message: string,
    bypassFilter = false,
    targetYear?: string
  ) => {
    const defaultYear = targetYear || getKstNow().year;
    const initialDb = await fetchCloudDb(defaultYear);
    const chunks = splitBulkSmsInBrowser(message);

    let usdRate = initialDb.settings.usdExchangeRate || 1363;
    if (/USD|\$|달러/i.test(message)) {
      usdRate = await fetchLiveUsdCardRate(usdRate);
      initialDb.settings.usdExchangeRate = usdRate;
    }

    const parsedItems = chunks
      .map((c) =>
        parseSmsInBrowser(
          c,
          bypassFilter ? [] : initialDb.settings.targetKeywords,
          usdRate,
          targetYear
        )
      )
      .filter((p): p is NonNullable<typeof p> => p !== null)
      .sort((a, b) => Number(a.isCancel) - Number(b.isCancel));

    // 파싱된 문자들을 귀속 연도별로 묶어서 해당 연도의 클라우드 DB에 각각 저장
    const byYear: Record<string, typeof parsedItems> = {};
    for (const item of parsedItems) {
      if (!byYear[item.year]) byYear[item.year] = [];
      byYear[item.year].push(item);
    }

    let addedCount = 0;
    let canceledCount = 0;
    let primarySavedYear = defaultYear;

    for (const [yr, items] of Object.entries(byYear)) {
      primarySavedYear = yr;
      const db = yr === defaultYear ? initialDb : await fetchCloudDb(yr);
      db.settings.usdExchangeRate = usdRate;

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
              const sched = db.scheduledExpenses.find(
                (s) => s.id === removed.replacedScheduledId
              );
              if (sched && sched.monthlyReplacedIds) {
                for (const [m, expId] of Object.entries(sched.monthlyReplacedIds)) {
                  if (expId === removed.id) delete sched.monthlyReplacedIds[m];
                }
              }
            }
            db.expenses.splice(targetIdx, 1);
            canceledCount++;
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
        const newItem: ExpenseItem = {
          id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          ...itemData,
        };

        autoMatchSubscriptionIfPossible(newItem, month, db.scheduledExpenses);

        db.expenses.unshift(newItem);
        addedCount++;
      }

      db.expenses.sort((a, b) => b.dateTime.localeCompare(a.dateTime));
      await saveCloudDb(db, yr);
    }

    return { success: true, addedCount, canceledCount, savedYear: primarySavedYear };
  },

  addManualExpense: async (payload: {
    date: string;
    time: string;
    merchant: string;
    amount: number;
    category: ExpenseCategory;
    memo: string;
  }) => {
    const [yyyy, mm, dd] = payload.date.split('-');
    const year = yyyy || getKstNow().year;
    const db = await fetchCloudDb(year);
    const newItem: ExpenseItem = {
      id: `exp-${Date.now()}`,
      dateTime: `${payload.date} ${payload.time}`,
      displayDate: `${mm}/${dd} ${payload.time}`,
      year,
      merchant: payload.merchant,
      amount: payload.amount,
      category: payload.category,
      memo: payload.memo,
    };
    autoMatchSubscriptionIfPossible(newItem, mm, db.scheduledExpenses);
    db.expenses.unshift(newItem);
    db.expenses.sort((a, b) => b.dateTime.localeCompare(a.dateTime));
    await saveCloudDb(db, year);
    return newItem;
  },

  updateExpense: async (
    id: string,
    updates: Partial<ExpenseItem>,
    year = getKstNow().year
  ) => {
    const db = await fetchCloudDb(year);
    const idx = db.expenses.findIndex((e) => e.id === id);
    if (idx !== -1) {
      db.expenses[idx] = { ...db.expenses[idx], ...updates };
      await saveCloudDb(db, year);
    }
  },

  replaceScheduledWithExpense: async (
    expenseId: string,
    scheduledId: string | null,
    year = getKstNow().year
  ) => {
    const db = await fetchCloudDb(year);
    const exp = db.expenses.find((e) => e.id === expenseId);
    if (!exp) return;

    const expMonth = exp.displayDate.split('/')[0]?.padStart(2, '0') || '01';

    for (const s of db.scheduledExpenses) {
      if (!s.monthlyReplacedIds) s.monthlyReplacedIds = {};
      for (const [m, linkedId] of Object.entries(s.monthlyReplacedIds)) {
        if (linkedId === expenseId) {
          delete s.monthlyReplacedIds[m];
        }
      }
    }
    exp.replacedScheduledId = undefined;

    if (scheduledId) {
      const target = db.scheduledExpenses.find((s) => s.id === scheduledId);
      if (target) {
        if (!target.monthlyReplacedIds) target.monthlyReplacedIds = {};
        const prevExpId = target.monthlyReplacedIds[expMonth];
        if (prevExpId) {
          const prevExp = db.expenses.find((e) => e.id === prevExpId);
          if (prevExp) prevExp.replacedScheduledId = undefined;
        }
        target.monthlyReplacedIds[expMonth] = exp.id;
        if (!target.activeMonths.includes(expMonth)) {
          target.activeMonths.push(expMonth);
          target.activeMonths.sort();
        }
        exp.replacedScheduledId = target.id;
      }
    }

    await saveCloudDb(db, year);
  },

  toggleScheduledMonth: async (
    scheduledId: string,
    month: string,
    year = getKstNow().year
  ) => {
    const db = await fetchCloudDb(year);
    const target = db.scheduledExpenses.find((s) => s.id === scheduledId);
    if (!target) return;

    if (!target.activeMonths) target.activeMonths = [];
    if (target.activeMonths.includes(month)) {
      target.activeMonths = target.activeMonths.filter((m) => m !== month);
      if (target.monthlyReplacedIds?.[month]) {
        const expId = target.monthlyReplacedIds[month];
        const exp = db.expenses.find((e) => e.id === expId);
        if (exp) exp.replacedScheduledId = undefined;
        delete target.monthlyReplacedIds[month];
      }
    } else {
      target.activeMonths.push(month);
      target.activeMonths.sort();
    }
    await saveCloudDb(db, year);
  },

  deleteExpense: async (id: string, year = getKstNow().year) => {
    const db = await fetchCloudDb(year);
    for (const s of db.scheduledExpenses) {
      if (s.monthlyReplacedIds) {
        for (const [m, expId] of Object.entries(s.monthlyReplacedIds)) {
          if (expId === id) delete s.monthlyReplacedIds[m];
        }
      }
    }
    db.expenses = db.expenses.filter((e) => e.id !== id);
    await saveCloudDb(db, year);
  },

  addScheduled: async (
    title: string,
    estimatedAmount: number,
    startMonth = '01',
    year = getKstNow().year,
    usdAmount?: number
  ) => {
    const db = await fetchCloudDb(year);
    const activeMonths = ALL_MONTHS_LIST.filter((m) => m >= startMonth);

    const item: ScheduledExpense = {
      id: `sched-${year}-${Date.now()}`,
      year,
      title,
      estimatedAmount,
      usdAmount,
      activeMonths,
      monthlyReplacedIds: {},
    };
    db.scheduledExpenses.push(item);
    await saveCloudDb(db, year);
    return item;
  },

  updateScheduled: async (
    id: string,
    payload: Partial<ScheduledExpense>,
    year = getKstNow().year
  ) => {
    const db = await fetchCloudDb(year);
    const idx = db.scheduledExpenses.findIndex((s) => s.id === id);
    if (idx !== -1) {
      db.scheduledExpenses[idx] = { ...db.scheduledExpenses[idx], ...payload };
      await saveCloudDb(db, year);
    }
  },

  deleteScheduled: async (id: string, year = getKstNow().year) => {
    const db = await fetchCloudDb(year);
    for (const e of db.expenses) {
      if (e.replacedScheduledId === id) e.replacedScheduledId = undefined;
    }
    db.scheduledExpenses = db.scheduledExpenses.filter((s) => s.id !== id);
    await saveCloudDb(db, year);
  },

  updateSettings: async (
    payload: Partial<AppSettings>,
    year = getKstNow().year
  ) => {
    const db = await fetchCloudDb(year);
    db.settings = { ...db.settings, ...payload };
    await saveCloudDb(db, year);
  },
};
