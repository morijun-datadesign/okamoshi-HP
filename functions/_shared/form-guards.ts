/**
 * 申込フォーム入力ガード共通モジュール（サーバーサイド検証・正規化）
 *
 * - 在籍小中学校名のオートフィル誤爆（生徒名・保護者名の一致）の検証（自由入力・略称は許容）
 * - 住所（町名・丁目・番地）における都道府県・市区町村・町名の重複自動クレンジング
 */

export interface PersonNameFields {
  studentName?: string;
  studentLastName?: string;
  studentFirstName?: string;
  studentKana?: string;
  studentKanaLastName?: string;
  studentKanaFirstName?: string;
  parentName?: string;
  parentLastName?: string;
  parentFirstName?: string;
  parentKana?: string;
  parentKanaLastName?: string;
  parentKanaFirstName?: string;
}

export type SchoolValidationCode =
  | "empty"
  | "matches_person_name"
  | "incomplete_school_name"
  | "missing_school_keyword";

export interface SchoolValidationResult {
  valid: boolean;
  code?: SchoolValidationCode;
  message?: string;
  normalized?: string;
}

const FORMAL_SCHOOL_SUFFIX_RE =
  /(?:中学校|小学校|学園|義務教育学校|中等教育学校|特別支援学校|支援学校|高等学校|高校)$/;
const SCHOOL_KEYWORD_RE =
  /[中小校高附]|学園|義務|教育|支援|学院|学舎|スクール|school|academy|elem|junior|high/i;

/**
 * NFKC正規化および全角・半角空白除去を行う
 */
export const normalizeCompact = (raw: string): string =>
  String(raw || "")
    .normalize("NFKC")
    .replace(/[\s\u3000]+/g, "")
    .trim();

/**
 * ひらがなをカタカナへ統一する（姓・名・フリガナの表記揺れ対策）
 */
export const toKatakana = (raw: string): string =>
  String(raw || "").replace(/[\u3041-\u3096]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0x60));

/**
 * ガード②：先頭に1文字以上の校名がある場合のみ末尾「中学生」「小学生」を「中学校」「小学校」へ自動正規化する
 * （「中学生」「小学生」単独入力は書き換えず後続バリデーションでブロック）
 */
export const normalizeSchoolName = (raw: string): string => {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const compact = normalizeCompact(trimmed);
  if (compact === "中学生" || compact === "小学生") {
    return trimmed;
  }
  return trimmed.replace(/中学生$/, "中学校").replace(/小学生$/, "小学校");
};

export interface PersonNameSets {
  exactTokens: Set<string>;
  fullNameTokens: Set<string>;
  firstNameTokens: Set<string>;
}

/**
 * 生徒・保護者の「完全一致トークン」「フルネーム（3文字以上）」「名（2文字以上）」を構築する
 */
export const collectPersonNameSets = (names: PersonNameFields): PersonNameSets => {
  const exactTokens = new Set<string>();
  const fullNameTokens = new Set<string>();
  const firstNameTokens = new Set<string>();

  const addToSet = (set: Set<string>, raw?: string, minLen = 1): void => {
    const compact = normalizeCompact(raw || "");
    if (!compact || compact.length < minLen) return;
    set.add(compact);
    set.add(toKatakana(compact));
  };

  const registerExact = (raw?: string): void => {
    const val = String(raw || "").trim();
    if (!val) return;
    addToSet(exactTokens, val, 1);
    const parts = val.split(/[\s\u3000]+/).filter(Boolean);
    for (const part of parts) {
      addToSet(exactTokens, part, 1);
    }
  };

  const registerFullNameAndFirst = (fullRaw?: string, lastRaw?: string, firstRaw?: string): void => {
    const hasSplit = Boolean(String(lastRaw || "").trim() && String(firstRaw || "").trim());
    if (hasSplit) {
      addToSet(fullNameTokens, `${lastRaw || ""}${firstRaw || ""}`, 3);
    }
    const fullStr = String(fullRaw || "").trim();
    if (fullStr) {
      const parts = fullStr.split(/[\s\u3000]+/).filter(Boolean);
      if (parts.length >= 2 || !String(lastRaw || "").trim() || !String(firstRaw || "").trim()) {
        addToSet(fullNameTokens, fullStr, 3);
      }
      if (parts.length >= 2) {
        addToSet(firstNameTokens, parts.slice(1).join(""), 2);
      }
    }
    if (String(firstRaw || "").trim()) {
      addToSet(firstNameTokens, firstRaw, 2);
    }
  };

  registerExact(names.studentName);
  registerExact(names.studentLastName);
  registerExact(names.studentFirstName);
  if (names.studentLastName || names.studentFirstName) {
    registerExact(`${names.studentLastName || ""}${names.studentFirstName || ""}`);
  }
  registerFullNameAndFirst(names.studentName, names.studentLastName, names.studentFirstName);

  registerExact(names.studentKana);
  registerExact(names.studentKanaLastName);
  registerExact(names.studentKanaFirstName);
  if (names.studentKanaLastName || names.studentKanaFirstName) {
    registerExact(`${names.studentKanaLastName || ""}${names.studentKanaFirstName || ""}`);
  }
  registerFullNameAndFirst(names.studentKana, names.studentKanaLastName, names.studentKanaFirstName);

  registerExact(names.parentName);
  registerExact(names.parentLastName);
  registerExact(names.parentFirstName);
  if (names.parentLastName || names.parentFirstName) {
    registerExact(`${names.parentLastName || ""}${names.parentFirstName || ""}`);
  }
  registerFullNameAndFirst(names.parentName, names.parentLastName, names.parentFirstName);

  registerExact(names.parentKana);
  registerExact(names.parentKanaLastName);
  registerExact(names.parentKanaFirstName);
  if (names.parentKanaLastName || names.parentKanaFirstName) {
    registerExact(`${names.parentKanaLastName || ""}${names.parentKanaFirstName || ""}`);
  }
  registerFullNameAndFirst(names.parentKana, names.parentKanaLastName, names.parentKanaFirstName);

  return { exactTokens, fullNameTokens, firstNameTokens };
};

/**
 * 生徒・保護者の「姓」「名」「フルネーム」「セイ」「メイ」「フルフリガナ」の比較用セットを構築する
 */
export const collectPersonNameTokens = (names: PersonNameFields): Set<string> =>
  collectPersonNameSets(names).exactTokens;

/**
 * 在籍小中学校名の3重バリデーション（ADR-021）
 * 1. 氏名完全一致・フルネーム3文字以上部分一致・正式語尾以外の名(2文字以上)含有ブロック
 * 2. 先頭校名あり末尾「中学生」「小学生」→「中学校」「小学校」自動正規化＆単独語ブロック
 * 3. 学校関連キーワードを含まない2〜5文字ブロック
 */
export const validateSchoolName = (
  schoolNameRaw: string,
  names: PersonNameFields = {}
): SchoolValidationResult => {
  if (!normalizeCompact(schoolNameRaw)) {
    return {
      valid: false,
      code: "empty",
      message: "在籍小中学校名を入力してください。",
    };
  }

  const normalized = normalizeSchoolName(schoolNameRaw);
  const compact = normalizeCompact(normalized);
  const compactKana = toKatakana(compact);

  // ガード①：氏名完全一致 ＋ フルネーム3文字以上部分一致 ＋ 名(2文字以上)含有
  const { exactTokens, fullNameTokens, firstNameTokens } = collectPersonNameSets(names);
  const isExactMatch = exactTokens.has(compact) || exactTokens.has(compactKana);
  let isFullNamePartialMatch = false;
  if (!isExactMatch && compact.length >= 3) {
    for (const fn of fullNameTokens) {
      if (fn.includes(compact) || fn.includes(compactKana)) {
        isFullNamePartialMatch = true;
        break;
      }
    }
  }
  let hasFirstNameMatch = false;
  if (!isExactMatch && !isFullNamePartialMatch && !FORMAL_SCHOOL_SUFFIX_RE.test(compact)) {
    for (const first of firstNameTokens) {
      if (compact.includes(first) || compactKana.includes(first)) {
        hasFirstNameMatch = true;
        break;
      }
    }
  }

  if (isExactMatch || isFullNamePartialMatch || hasFirstNameMatch) {
    return {
      valid: false,
      code: "matches_person_name",
      message: "在籍校欄にお名前が入力されています。在籍されている小・中学校名をご入力ください。",
    };
  }

  // ガード②：単独の「中学生」「小学生」は学校名未入力としてブロック
  if (compact === "中学生" || compact === "小学生") {
    return {
      valid: false,
      code: "incomplete_school_name",
      message: "学校名が入力されていません。「〇〇中学校」「〇〇小学校」のように学校名をご入力ください。",
    };
  }

  // ガード③：学校関連キーワードを1文字も含まない2〜5文字をブロック
  if (compact.length >= 2 && compact.length <= 5 && !SCHOOL_KEYWORD_RE.test(compact)) {
    return {
      valid: false,
      code: "missing_school_keyword",
      message: "学校名（「〇〇中学校」「〇〇小学校」「〇〇学園」など）を正しくご入力ください。",
    };
  }

  return { valid: true, normalized };
};

/**
 * 先頭の都道府県名・市区町村名（郡名付き/政令指定都市区含む）プレフィックスを安全に除去する
 */
export const stripPrefCityPrefix = (raw: string, pref = "", city = ""): string => {
  let s = String(raw || "").trim();
  if (!s) return "";

  const cleanPref = String(pref || "").trim();
  if (cleanPref && s.startsWith(cleanPref)) {
    const rest = s.slice(cleanPref.length).replace(/^[\s\u3000]+/, "");
    if (rest.replace(/[\s\u3000]+/g, "")) {
      s = rest;
    }
  }

  const cleanCity = String(city || "").trim();
  if (cleanCity) {
    if (s.startsWith(cleanCity)) {
      const rest = s.slice(cleanCity.length).replace(/^[\s\u3000]+/, "");
      if (rest.replace(/[\s\u3000]+/g, "")) {
        s = rest;
      }
    } else {
      const subMatch = cleanCity.match(/^(.+郡)(.+[町村])$/) || cleanCity.match(/^(.+市)(.+区)$/);
      if (subMatch && subMatch[2] && s.startsWith(subMatch[2])) {
        const rest = s.slice(subMatch[2].length).replace(/^[\s\u3000]+/, "");
        if (rest.replace(/[\s\u3000]+/g, "")) {
          s = rest;
        }
      }
    }
  }

  return s.trim();
};

/**
 * 例: town="福田町福田", street="福田2413-6" のとき、末尾サフィックス重複部分 "福田" を返す
 * 誤爆防止のため、2文字以上の非数字文字列かつ直後が数字・漢数字始まりに限定する
 */
export const findDuplicateTownSuffix = (town: string, street: string): string => {
  const cleanTown = String(town || "").trim();
  const cleanStreet = String(street || "").trim();
  const lenTown = cleanTown.length;
  if (lenTown < 3 || !cleanStreet) return "";

  for (let len = lenTown - 1; len >= 2; len--) {
    const suffix = cleanTown.slice(lenTown - len);
    if (/[0-9０-９]/.test(suffix)) continue;
    if (cleanStreet.startsWith(suffix)) {
      const after = cleanStreet.slice(suffix.length);
      if (/^(?:[\s\u3000]+)?[0-9０-９〇一二三四五六七八九十]/.test(after)) {
        return suffix;
      }
    }
  }
  return "";
};

/**
 * 単一の「町名・丁目・番地」文字列内の重複（"長尾 長尾1441-1" や "福田町福田 福田2413-6" など）および
 * 地域名重複（"岡山県英田郡西粟倉村長尾1441-1" など）を正規化する
 */
export const dedupeSingleAddressLine = (rawAddr1: string, pref = "", city = ""): string => {
  let s = stripPrefCityPrefix(String(rawAddr1 || "").trim(), pref, city);
  if (!s) return "";

  for (let i = 0; i < 4; i++) {
    const m = s.match(/^([^\s\u3000]+)[\s\u3000]+(.+)$/);
    if (!m) break;

    const head = stripPrefCityPrefix(m[1].trim(), pref, city);
    const tail = stripPrefCityPrefix(m[2].trim(), pref, city);

    if (head && !/[0-9０-９]/.test(head)) {
      if (tail.startsWith(head)) {
        s = tail;
        continue;
      }
      const dupSuffix = findDuplicateTownSuffix(head, tail);
      if (dupSuffix) {
        const rest = tail.slice(dupSuffix.length).replace(/^[\s\u3000]+/, "");
        s = rest ? `${head} ${rest}` : head;
        break;
      }
    }

    const normalizedPair = `${head} ${tail}`.trim();
    if (normalizedPair !== s) {
      s = normalizedPair;
      break;
    }
    break;
  }

  return s.trim();
};

/**
 * 町名（town）と番地（street）を重複なく安全に結合する
 */
export const combineTownAndStreet = (params: {
  pref?: string;
  city?: string;
  town?: string;
  street?: string;
}): string => {
  const pref = params.pref || "";
  const city = params.city || "";
  const cleanTown = stripPrefCityPrefix(params.town || "", pref, city);
  const cleanStreet = stripPrefCityPrefix(params.street || "", pref, city);

  if (!cleanTown) {
    return dedupeSingleAddressLine(cleanStreet, pref, city);
  }
  if (!cleanStreet) {
    return dedupeSingleAddressLine(cleanTown, pref, city);
  }
  if (cleanStreet.startsWith(cleanTown)) {
    return dedupeSingleAddressLine(cleanStreet, pref, city);
  }
  const dupSuffix = findDuplicateTownSuffix(cleanTown, cleanStreet);
  if (dupSuffix) {
    const rest = cleanStreet.slice(dupSuffix.length).replace(/^[\s\u3000]+/, "");
    return rest ? `${cleanTown} ${rest}` : cleanTown;
  }

  return dedupeSingleAddressLine(`${cleanTown} ${cleanStreet}`, pref, city);
};

/**
 * 町名・丁目・番地（addr1）の正規化統合エントリポイント
 */
export const cleanAddressLine1 = (params: {
  pref?: string;
  city?: string;
  town?: string;
  addr1?: string;
}): string => {
  const pref = params.pref || "";
  const city = params.city || "";
  const town = String(params.town || "").trim();
  const addr1 = String(params.addr1 || "").trim();

  if (town) {
    return combineTownAndStreet({ pref, city, town, street: addr1 });
  }
  return dedupeSingleAddressLine(addr1, pref, city);
};
