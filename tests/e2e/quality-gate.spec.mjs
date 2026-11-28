/**
 * 品質ゲート [2][3][4]: 実ブラウザ描画・コンソールエラーゼロ・表示崩れ・SEO/アクセシビリティ検査
 *  - PC 1280px / スマホ 375px の2プロジェクトで全ページを検査
 *  - /api/* はフィクスチャでモック（ネットワーク・D1 の状態に依存せず決定的に検査）
 *  - 計測タグ（GTM / Clarity）や Turnstile 等の外部スクリプトは遮断
 */
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { examGuidesFixture, cramSchoolsFixture } from './fixtures/api-fixtures.mjs';

const KNOWN = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'tests/e2e/known-issues.json'), 'utf8'));

// ------------------------------------------------------------------ 対象ページ
const articleIds = fs.readdirSync('news', { withFileTypes: true })
  .filter((d) => d.isDirectory() && d.name !== 'preview' && fs.existsSync(path.join('news', d.name, 'index.html')))
  .map((d) => d.name);

const PAGES = [
  { path: '/', name: 'トップ', schedule: true },
  { path: '/lp', name: 'LP', schedule: true },
  { path: '/news', name: 'お知らせ一覧', articleList: true },
  { path: '/blog.html', name: 'お知らせ・受験情報（blog）' },
  { path: '/apply', name: '申込フォーム' },
  { path: '/apply/success', name: '申込完了（サンクス画面）' },
  { path: '/schools', name: '実施塾一覧' },
  { path: '/contact', name: 'お問い合わせ' },
  { path: '/contact/individual', name: 'お問い合わせ（個人）' },
  { path: '/contact/organization', name: 'お問い合わせ（団体）' },
  { path: '/tokushoho', name: '特定商取引法' },
  { path: '/privacy', name: 'プライバシーポリシー' },
  ...articleIds.map((id) => ({ path: `/news/${id}/`, name: `記事 ${id}`, article: id })),
];

// スマート品質ゲート（高速モード）用フィルタ:
// QG_TARGET_PATHS が指定されている場合は変更された該当ページのみ走査する。
// ※ @critical-forms（お問い合わせ・お申し込みフォームE2Eテスト）はモードを問わず毎回100%実行される。
const TARGET_PATHS_SET = process.env.QG_TARGET_PATHS !== undefined
  ? new Set(process.env.QG_TARGET_PATHS.split(',').map((s) => s.trim()).filter(Boolean))
  : null;
const ACTIVE_PAGES = TARGET_PATHS_SET !== null
  ? PAGES.filter((pg) => TARGET_PATHS_SET.has(pg.path))
  : PAGES;

// 描画に必須の外部リソースのみ許可（計測タグ GTM / Clarity 等は遮断）
// ※ 全ページ /css/style.min.css（ビルド済み静的CSS）へ移行済みのため Tailwind Play CDN は禁止
const ALLOW_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com', 'images.microcms-assets.io']);

async function setupPage(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const loc = msg.location()?.url || '';
    // 遮断した外部ドメイン由来のリソース読込エラーは対象外（自サイト起因のエラーのみ検出）
    if (loc && !loc.startsWith('http://127.0.0.1') && !(process.env.QG_BASE_URL && loc.startsWith(process.env.QG_BASE_URL))) return;
    if (/net::ERR_(FAILED|BLOCKED_BY_CLIENT|ABORTED)/.test(msg.text())) return;
    errors.push(`console.error: ${msg.text()}`);
  });

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const local = url.hostname === '127.0.0.1' || (process.env.QG_BASE_URL && url.origin === new URL(process.env.QG_BASE_URL).origin);
    if (local && url.pathname.startsWith('/api/') && !process.env.QG_BASE_URL) {
      if (url.pathname.startsWith('/api/exam-guides')) return route.fulfill({ json: examGuidesFixture });
      if (url.pathname.startsWith('/api/cram-schools')) return route.fulfill({ json: cramSchoolsFixture });
      if (url.pathname.startsWith('/api/address')) {
        const rawZip = url.searchParams.get('zip') || '';
        const zip = rawZip
          .replace(/[０-９]/g, (s) => String.fromCharCode(s.charCodeAt(0) - 0xfee0))
          .replace(/\D/g, '');
        const mockZips = {
          '7000822': { zip: '7000822', prefecture: '岡山県', city: '岡山市北区', town: '表町' },
          '7000024': { zip: '7000024', prefecture: '岡山県', city: '岡山市北区', town: '駅元町' },
          '7100055': { zip: '7100055', prefecture: '岡山県', city: '倉敷市', town: '阿知' },
          '7080004': { zip: '7080004', prefecture: '岡山県', city: '津山市', town: '山北' },
        };
        if (!/^\d{7}$/.test(zip)) {
          return route.fulfill({ status: 200, json: { error: 'invalid_zip' } });
        }
        if (mockZips[zip]) {
          return route.fulfill({ status: 200, json: mockZips[zip] });
        }
        return route.fulfill({ status: 200, json: { error: 'not_found' } });
      }
      return route.fulfill({ json: { success: true, results: [], schools: [] } });
    }
    if (local || ALLOW_HOSTS.has(url.hostname) || url.protocol === 'data:') return route.continue();
    return route.abort('blockedbyclient');
  });
  return errors;
}

async function settle(page) {
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  // 遅延読み込み画像・スクロール連動要素を発火させるため最下部までスクロール
  await page.evaluate(async () => {
    const step = Math.max(400, window.innerHeight * 0.8);
    for (let y = 0; y < document.body.scrollHeight; y += step) {
      window.scrollTo(0, y);
      await new Promise((r) => setTimeout(r, 60));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await page.waitForTimeout(400);
}

for (const pg of ACTIVE_PAGES) {
  test(`${pg.name} (${pg.path})`, async ({ page }, testInfo) => {
    const isSP = testInfo.project.name.startsWith('sp');
    const errors = await setupPage(page);

    const res = await page.goto(pg.path, { waitUntil: 'domcontentloaded' });
    expect(res?.status(), 'HTTPステータス').toBeLessThan(400);
    await settle(page);

    // ---- [3] コンソールエラー / ページエラー ゼロ
    expect(errors, 'pageerror / console.error が発生しています').toEqual([]);

    // ---- [4] Tailwind Play CDN ゼロ強制（全ページ /css/style.min.css 統一）
    expect(
      await page.locator('script[src*="cdn.tailwindcss.com"], link[href*="cdn.tailwindcss.com"]').count(),
      'Tailwind Play CDN（cdn.tailwindcss.com）が残存しています'
    ).toBe(0);

    // ---- [2] ゴミ文字列・未解決プレースホルダー・読み込み中のまま停止
    const text = await page.evaluate(() => document.body.innerText);
    const garbage = [
      [/【★画像挿入/, '未置換の画像プレースホルダー'],
      [/\[object Object\]/, '[object Object]'],
      [/(^|[\s「（(：:])(undefined|null|NaN)(?=[\s」）)]|$)/m, 'undefined / null / NaN'],
      [/\b(TODO|FIXME)\b/, 'TODO / FIXME'],
      [/LOADING\.\.\.|読み込み中\.\.\.|取得中\.\.\./, '読み込み中表示のまま停止'],
      [/データを取得できませんでした/, 'データ取得エラー表示'],
    ];
    for (const [re, label] of garbage) {
      const m = text.match(re);
      expect(m, `${label} が表示されています: "${m ? text.slice(Math.max(0, m.index - 30), m.index + 40).replace(/\s+/g, ' ') : ''}"`).toBeNull();
    }

    // ---- [3] 画像が実際に描画されていること（表示中の <img> はすべて読み込み完了・サイズ>0）
    const broken = await page.evaluate(async () => {
      const imgs = [...document.images].filter((img) => img.offsetParent !== null && img.getBoundingClientRect().width > 0);
      // 横スクロールのカルーセル等で未発火の loading="lazy" 画像も強制的に読み込んで実在・デコード可否を確認
      imgs.forEach((img) => { img.loading = 'eager'; });
      await Promise.all(imgs.map((img) => (img.complete ? null : new Promise((r) => {
        img.addEventListener('load', r, { once: true });
        img.addEventListener('error', r, { once: true });
        setTimeout(r, 8000);
      }))));
      return imgs.filter((img) => !(img.complete && img.naturalWidth > 0)).map((img) => img.currentSrc || img.src);
    });
    expect(broken, '読み込めていない画像があります').toEqual([]);

    // ---- [3] スマホ幅で意図しない横スクロール・はみ出しがないこと
    if (isSP) {
      const overflow = await page.evaluate(() => {
        const vw = document.documentElement.clientWidth;
        const out = [];
        if (document.documentElement.scrollWidth > vw + 1) out.push(`document.scrollWidth=${document.documentElement.scrollWidth} > ${vw}`);
        // 横スクロール領域の中身、および固定配置パネル（閉じたドロワーメニュー等）の中身は対象外
        const scrollable = (el) => {
          for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
            const cs = getComputedStyle(p);
            if (['auto', 'scroll', 'hidden', 'clip'].includes(cs.overflowX) || cs.position === 'fixed') return true;
          }
          return false;
        };
        for (const el of document.body.querySelectorAll('*')) {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) continue;
          const cs = getComputedStyle(el);
          if (cs.position === 'fixed' || cs.visibility === 'hidden' || cs.display === 'none') continue;
          if ((r.right > vw + 2 || r.left < -2) && !scrollable(el)) {
            out.push(`<${el.tagName.toLowerCase()} class="${(el.className?.baseVal ?? el.className ?? '').toString().slice(0, 60)}"> right=${Math.round(r.right)}`);
            if (out.length >= 5) break;
          }
        }
        return out;
      });
      expect(overflow, 'スマホ幅(375px)で横にはみ出している要素があります').toEqual([]);
    }

    // ---- ページ固有: 実施日程・会場リストが描画され、会場名が省略されず注釈が控えめに表示されること
    if (pg.schedule) {
      const list = page.locator('#schedule-list');
      await expect(list).toBeVisible();
      await expect(list.locator(':scope > div')).toHaveCount(3);
      await expect(list).toContainText('津山圏域雇用労働センター');
      const venue = await page.evaluate(() => {
        const listEl = document.getElementById('schedule-list');
        const note = [...listEl.querySelectorAll('div')].find((d) => d.textContent.trim() === '※会場は弊社にて決定');
        const main = [...listEl.querySelectorAll('div')].find((d) => d.textContent.trim().startsWith('津山福祉総合会館'));
        if (!note || !main) return null;
        const truncated = [...listEl.querySelectorAll('*')].some((e) => {
          const cs = getComputedStyle(e);
          return cs.textOverflow === 'ellipsis' || (e.scrollWidth > e.clientWidth + 1 && cs.overflow === 'hidden');
        });
        return {
          ratio: parseFloat(getComputedStyle(note).fontSize) / parseFloat(getComputedStyle(main).fontSize),
          color: getComputedStyle(note).color,
          truncated,
        };
      });
      expect(venue, '津山会場の会場名本体と ※注釈 が別要素で描画されていません').not.toBeNull();
      expect(venue.ratio, '※注釈のフォントサイズは本体の約0.85倍').toBeGreaterThan(0.8);
      expect(venue.ratio).toBeLessThan(0.9);
      expect(venue.color, '※注釈の色は text-slate-500').toBe('rgb(100, 116, 139)');
      expect(venue.truncated, '会場名が1行省略（ellipsis）されています').toBe(false);

      // 申込ボタン直下のお申し込み手順解説動画モーダルの開閉・遅延読み込み検証
      const guideBtn = page.locator('#open-apply-guide-video-btn');
      await expect(guideBtn, 'お申し込み手順動画ボタンが表示されていること').toBeVisible();
      await expect(guideBtn).toContainText('初めての方へ：お申し込み手順を動画で見る（3分）');
      const guideModal = page.locator('#apply-guide-video-modal');
      const modalVideo = page.locator('#apply-guide-modal-video');
      await expect(guideModal).toBeHidden();
      await expect(modalVideo).toHaveAttribute('preload', 'none');
      await expect(modalVideo).toHaveAttribute('data-src', 'https://pub-ba61870bbe1442af87f84c258e756736.r2.dev/apply-guide.mp4');
      expect(await modalVideo.getAttribute('src'), '初期表示時は src 未設定で通信ゼロであること').toBeNull();
      await guideBtn.click();
      await expect(guideModal, '動画ボタンクリックでモーダルが開くこと').toBeVisible();
      await expect(modalVideo).toHaveAttribute('src', 'https://pub-ba61870bbe1442af87f84c258e756736.r2.dev/apply-guide.mp4');
      await page.locator('#close-apply-guide-video-btn').click();
      await expect(guideModal, '閉じるボタンでモーダルが非表示になること').toBeHidden();
      const isModalVideoPaused = await modalVideo.evaluate((v) => v.paused);
      expect(isModalVideoPaused, 'モーダルを閉じた際に video.pause() が実行されていること').toBe(true);
    }

    if (pg.articleList) {
      expect(await page.locator('article a[href^="/news/"]').count(), 'お知らせ記事カード').toBeGreaterThan(0);
    }

    if (pg.article) {
      const body = await page.evaluate(() => {
        const el = document.querySelector('#article-body, .article-body, #article-content, article .prose, article');
        return el ? { len: el.innerText.trim().length, imgs: el.querySelectorAll('img').length } : { len: 0, imgs: 0 };
      });
      if (KNOWN.emptyArticleBodies.includes(pg.article)) {
        testInfo.annotations.push({ type: 'warning', description: `既知の課題: 記事 ${pg.article} の本文が空です（microCMSで本文の入力が必要）` });
      } else {
        expect(body.len, '記事本文が描画されていません').toBeGreaterThan(200);
      }
      // 本文内の .mp4 リンクがすべて <video controls> プレイヤーに変換されていること
      await expect(page.locator('#entry-content-body a[href*=".mp4"]'), '未変換の .mp4 リンクが残っていないこと').toHaveCount(0);
      if (pg.article === 'ynvbigkqcq') {
        const articleVideo = page.locator('#entry-content-body video[controls]');
        await expect(articleVideo, '記事本文内に <video controls> プレイヤーが描画されていること').toBeVisible();
        await expect(articleVideo).toHaveAttribute('src', 'https://pub-ba61870bbe1442af87f84c258e756736.r2.dev/apply-guide.mp4');
      }
    }

    // ---- [4] SEO・アクセシビリティ（PCプロジェクトのみで実施）
    if (!isSP) {
      const seo = await page.evaluate(() => {
        const meta = (sel) => document.querySelector(sel)?.getAttribute('content')?.trim() || '';
        // 表示中の見出しのみ対象（PC/SP 出し分けで display:none の重複見出しや、送信完了メッセージ等の非表示要素は除外）
        const visible = (el) => el.offsetParent !== null;
        const heads = [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(visible).map((h) => Number(h.tagName[1]));
        const jumps = [];
        for (let i = 1; i < heads.length; i++) if (heads[i] > heads[i - 1] + 1) jumps.push(`h${heads[i - 1]}→h${heads[i]}`);
        return {
          title: document.title.trim(),
          description: meta('meta[name="description"]'),
          ogTitle: meta('meta[property="og:title"]'),
          ogDescription: meta('meta[property="og:description"]'),
          ogImage: meta('meta[property="og:image"]'),
          h1: [...document.querySelectorAll('h1')].filter(visible).length,
          jumps: [...new Set(jumps)],
          noAlt: [...document.images].filter((i) => !i.hasAttribute('alt')).map((i) => i.getAttribute('src')),
          lang: document.documentElement.lang,
          faviconSvg: document.querySelector('link[rel="icon"][type="image/svg+xml"]')?.getAttribute('href') || '',
          faviconPng: document.querySelector('link[rel="icon"][type="image/png"][sizes="32x32"]')?.getAttribute('href') || '',
          appleTouchIcon: document.querySelector('link[rel="apple-touch-icon"][sizes="180x180"]')?.getAttribute('href') || '',
        };
      });
      expect(seo.title, '<title>').not.toBe('');
      expect(seo.description, '<meta name="description">').not.toBe('');
      expect(seo.ogTitle, 'og:title').not.toBe('');
      expect(seo.ogDescription, 'og:description').not.toBe('');
      expect(seo.ogImage, 'og:image').not.toBe('');
      expect(seo.lang, '<html lang>').toBe('ja');
      expect(seo.faviconSvg, 'SVGファビコン設定').toBe('/favicon.svg');
      expect(seo.faviconPng, '32x32 PNGファビコン設定').toBe('/favicon-32x32.png');
      expect(seo.appleTouchIcon, 'apple-touch-icon設定').toBe('/apple-touch-icon.png');
      expect(seo.h1, '表示中の <h1> はページに1つ').toBe(1);
      expect(seo.jumps, '見出し階層の飛び（例: h2→h4）').toEqual([]);
      expect(seo.noAlt, 'alt 属性のない画像').toEqual([]);
      await verifyReadableStyle(page.locator('h1:visible').first(), `${pg.name} の大見出し(h1)`);
    }
  });
}

// 要素の可視性・テキスト非空・背景色とのコントラスト比（非透明・非同化）を検証する共通ヘルパー
async function verifyReadableStyle(locator, label) {
  await expect(locator, `${label} が表示されていること`).toBeVisible();
  const textContent = (await locator.innerText()).trim();
  expect(textContent.length, `${label} のテキストが空でないこと`).toBeGreaterThan(0);

  const styleCheck = await locator.evaluate((el) => {
    const parseRgba = (str) => {
      const m = str && str.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*[,/]\s*([\d.]+))?\s*\)/i);
      if (!m) return null;
      return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] !== undefined ? Number(m[4]) : 1 };
    };
    const luminance = ({ r, g, b }) => {
      const toLinear = (c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
    };

    const cs = getComputedStyle(el);
    const opacity = parseFloat(cs.opacity || '1');
    const fg = parseRgba(cs.color);

    // 祖先要素をたどって実効背景色を取得（すべて透明なら白背景）
    let bg = { r: 255, g: 255, b: 255, a: 1 };
    for (let cur = el; cur && cur !== document.documentElement; cur = cur.parentElement) {
      const parsed = parseRgba(getComputedStyle(cur).backgroundColor);
      if (parsed && parsed.a > 0.1) {
        bg = parsed;
        break;
      }
    }

    const l1 = fg ? luminance(fg) : 0;
    const l2 = luminance(bg);
    const contrast = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);

    return {
      opacity,
      fgAlpha: fg ? fg.a : 0,
      fgColor: cs.color,
      bgColor: `rgb(${bg.r}, ${bg.g}, ${bg.b})`,
      contrast: Number(contrast.toFixed(2)),
    };
  });

  expect(styleCheck.opacity, `${label} の opacity が透明でないこと`).toBeGreaterThan(0.5);
  expect(styleCheck.fgAlpha, `${label} の文字色 alpha が透明でないこと`).toBeGreaterThan(0.5);
  expect(
    styleCheck.contrast,
    `${label} の文字色(${styleCheck.fgColor})が背景色(${styleCheck.bgColor})と同化していないこと`
  ).toBeGreaterThanOrEqual(3.0);
}

// ---- [3] お問い合わせフォーム（/contact/）のインタラクション・送信完了画面・学年プルダウン表記検査
test(
  '@critical-forms お問い合わせフォーム（/contact/）: 学年プルダウン表記＆個人・団体両タブ送信完了画面の視認性検査',
  { tag: '@critical-forms' },
  async ({ page }) => {
    const errors = await setupPage(page);

  // 外部スクリプト遮断環境向けに Turnstile オブジェクトをモック
  await page.addInitScript(() => {
    window.turnstile = {
      getResponse: () => 'mock-turnstile-token',
      execute: () => {},
      reset: () => {},
    };
  });

  // /api/contact をモック（実際に外部へメール送信せず 200 OK を返す）
  const submittedPayloads = [];
  await page.route('**/api/contact', async (route) => {
    const req = route.request();
    if (req.method() === 'POST') {
      submittedPayloads.push(req.postDataJSON());
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true, message: 'お問い合わせを受け付けました。' }),
      });
    }
    return route.continue();
  });

  await page.goto('/contact/', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.evaluate(() => document.fonts?.ready).catch(() => {});

  // Turnstile ウィジェットの属性検証（サポート外の data-size="invisible" 等でないこと）
  const contactTurnstileSizes = await page.locator('.cf-turnstile').evaluateAll((els) =>
    els.map((el) => el.getAttribute('data-size') || 'normal')
  );
  expect(contactTurnstileSizes.length).toBeGreaterThanOrEqual(2);
  for (const sz of contactTurnstileSizes) {
    expect(['compact', 'flexible', 'normal'], 'Turnstile の data-size が有効な値であること').toContain(sz);
  }

  // ----------------------------------------------------------------
  // 1. 「個人申込の方」タブ：学年プルダウン選択肢の表記テスト＆フォーム送信
  // ----------------------------------------------------------------
  await page.locator('#tab-btn-individual').click();
  await expect(page.locator('#container-individual')).toBeVisible();

  const gradeOptions = await page.locator('#student-grade option:not([disabled])').evaluateAll((opts) =>
    opts.map((o) => ({ value: o.value, label: o.textContent.trim() }))
  );
  expect(gradeOptions, '学年プルダウンの選択肢が指定のシンプル表記であること').toEqual([
    { value: '中学3年生', label: '中学3年生' },
    { value: '中学2年生', label: '中学2年生' },
    { value: '中学1年生', label: '中学1年生' },
    { value: '小学6年生', label: '小学6年生' },
    { value: 'その他', label: 'その他' },
  ]);
  for (const opt of gradeOptions) {
    expect(opt.label, '学年選択肢に不要なカッコ書きが含まれていないこと').not.toMatch(/[（(]/);
  }

  // 個人フォーム入力 → 送信
  await page.locator('#indiv-name').fill('岡山 花子');
  await page.locator('#indiv-kana').fill('オカヤマ ハナコ');
  await page.locator('#student-name').fill('岡山 太郎');
  await page.locator('#student-grade').selectOption('中学3年生');
  await page.locator('#indiv-email').fill('test-indiv@example.com');
  await page.locator('#indiv-tel').fill('090-0000-0000');
  await page.locator('#indiv-type').selectOption('個人受験のお申込み方法について');
  await page.locator('#indiv-message').fill('個人申込のテストお問い合わせです。');
  await page.locator('#privacy-agree-indiv').check();
  await page.locator('#submit-btn-indiv').click();

  // 個人フォーム送信後の完了画面検証
  await expect(page.locator('#individual-contact-form')).toBeHidden();
  const completeIndiv = page.locator('#complete-msg-indiv');
  await expect(completeIndiv).toBeVisible();

  const indivHeading = completeIndiv.locator('h2');
  const indivBody = completeIndiv.locator('p');
  const indivBtn = completeIndiv.locator('a');

  await expect(indivHeading).toHaveText('お問い合わせを受け付けました');
  await expect(indivBody).toContainText('お問い合わせいただきありがとうございます。');
  await expect(indivBody).toContainText('ご入力いただいたメールアドレス宛に自動返信メール（控え）をお送りいたしました。');
  await expect(indivBtn).toContainText('トップページへ戻る');

  await verifyReadableStyle(indivHeading, '個人タブ完了画面の見出し');
  await verifyReadableStyle(indivBody, '個人タブ完了画面の本文');
  await verifyReadableStyle(indivBtn, '個人タブ完了画面の導線ボタン');

  // ----------------------------------------------------------------
  // 2. 「塾・学校関係者様」タブ：フォーム送信＆完了画面テスト
  // ----------------------------------------------------------------
  await page.locator('#tab-btn-organization').click();
  await expect(page.locator('#container-organization')).toBeVisible();

  await page.locator('#org-name').fill('テスト学習塾');
  await page.locator('#org-branch').fill('岡山駅前校');
  await page.locator('#org-contact-name').fill('岡山 太郎');
  await page.locator('#org-contact-kana').fill('オカヤマ タロウ');
  await page.locator('#org-email').fill('test-org@example.com');
  await page.locator('#org-tel').fill('086-000-0000');
  await page.locator('#org-type').selectOption('模試導入のご検討・ご相談');
  await page.locator('#org-message').fill('塾・学校関係者様のテストお問い合わせです。');
  await page.locator('#privacy-agree-org').check();
  await page.locator('#submit-btn-org').click();

  // 塾・学校関係者様フォーム送信後の完了画面検証
  await expect(page.locator('#org-contact-form')).toBeHidden();
  const completeOrg = page.locator('#complete-msg-org');
  await expect(completeOrg).toBeVisible();

  const orgHeading = completeOrg.locator('h2');
  const orgBody = completeOrg.locator('p');
  const orgBtn = completeOrg.locator('a');

  await expect(orgHeading).toHaveText('お問い合わせを受け付けました');
  await expect(orgBody).toContainText('お問い合わせいただきありがとうございます。');
  await expect(orgBody).toContainText('ご入力いただいたメールアドレス宛に自動返信メール（控え）をお送りいたしました。');
  await expect(orgBtn).toContainText('トップページへ戻る');

  await verifyReadableStyle(orgHeading, '塾・学校タブ完了画面の見出し');
  await verifyReadableStyle(orgBody, '塾・学校タブ完了画面の本文');
  await verifyReadableStyle(orgBtn, '塾・学校タブ完了画面の導線ボタン');

  // APIモックが2回（individual / organization）正しく呼ばれたこと＆エラーゼロを確認
  expect(submittedPayloads.map((p) => p.type)).toEqual(['individual', 'organization']);
  expect(submittedPayloads[0].grade).toBe('中学3年生');
  expect(errors, 'フォーム送信中に pageerror / console.error が発生しています').toEqual([]);
});

// ---- [3] お申し込みフォーム（/apply/）の選択肢・決済UI・送信＆完了画面（/apply/success）視認性検査
test(
  '@critical-forms お申し込みフォーム（/apply/）: 選択肢・決済UIの動的表示＆会場×カード・自宅×コンビニ送信完了画面（/apply/success）視認性検査',
  { tag: '@critical-forms' },
  async ({ page }) => {
    const errors = await setupPage(page);

    // 外部スクリプト遮断環境向けに Turnstile オブジェクトをモック
    await page.addInitScript(() => {
      window.turnstile = {
        getResponse: () => 'mock-turnstile-token',
        execute: () => {},
        reset: () => {},
      };
    });

    // /api/create-checkout-session と /api/apply をモック（Stripe課金や外部メール送信を発生させない）
    const checkoutRequests = [];
    const applyRequests = [];

    await page.route('**/api/create-checkout-session', async (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const payload = req.postDataJSON();
        checkoutRequests.push(payload);
        const origin = new URL(req.url()).origin;
        const mockSessionId = `cs_test_e2e_apply_00${checkoutRequests.length}`;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            session_id: mockSessionId,
            url: `${origin}/apply/success?session_id=${mockSessionId}`,
          }),
        });
      }
      return route.continue();
    });

    await page.route('**/api/apply', async (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        applyRequests.push(req.postDataJSON());
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, message: 'お申し込みを受け付けました。' }),
        });
      }
      return route.continue();
    });

    await page.goto('/apply/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => document.fonts?.ready).catch(() => {});

    // Turnstile ウィジェットの属性検証（サポート外の data-size="invisible" 等でないこと）
    const applyTurnstileSizes = await page.locator('.cf-turnstile').evaluateAll((els) =>
      els.map((el) => el.getAttribute('data-size') || 'normal')
    );
    expect(applyTurnstileSizes.length).toBeGreaterThanOrEqual(1);
    for (const sz of applyTurnstileSizes) {
      expect(['compact', 'flexible', 'normal'], 'Turnstile の data-size が有効な値であること').toContain(sz);
    }

    // ----------------------------------------------------------------
    // 0. 最上部の操作手順解説動画アコーディオンの開閉・遅延読み込み・再生停止検証
    // ----------------------------------------------------------------
    const videoAccordion = page.locator('#apply-guide-video-accordion');
    await expect(videoAccordion, '操作手順動画アコーディオンが表示されていること').toBeVisible();
    const formGuideVideo = page.locator('#apply-form-guide-video');
    await expect(formGuideVideo).toHaveAttribute('preload', 'none');
    await expect(formGuideVideo).toHaveAttribute('data-src', 'https://pub-ba61870bbe1442af87f84c258e756736.r2.dev/apply-guide.mp4');
    expect(await formGuideVideo.getAttribute('src'), '初期表示時は src 未設定で通信ゼロであること').toBeNull();
    const videoAccordionSummary = videoAccordion.locator('summary');
    await expect(videoAccordionSummary).toContainText('入力方法で迷ったら：操作手順を動画で見る（3分）');
    await videoAccordionSummary.click();
    await expect(videoAccordion).toHaveAttribute('open', '');
    await expect(formGuideVideo).toBeVisible();
    await expect(formGuideVideo).toHaveAttribute('src', 'https://pub-ba61870bbe1442af87f84c258e756736.r2.dev/apply-guide.mp4');
    await videoAccordionSummary.click();
    const isFormVideoPaused = await formGuideVideo.evaluate((v) => v.paused);
    expect(isFormVideoPaused, 'アコーディオンを閉じた際に video.pause() が実行されていること').toBe(true);

    // ----------------------------------------------------------------
    // 1. 学年ボタン群の表記検証（不要なカッコ書きや旧表記がないこと）
    // ----------------------------------------------------------------
    const gradeButtons = await page.locator('#gradeButtonGroup button').evaluateAll((btns) =>
      btns.map((b) => ({ id: b.id, text: b.textContent.trim() }))
    );
    expect(gradeButtons, '学年選択ボタンの表記がシンプルで統一されていること').toEqual([
      { id: 'grade-btn-sho6', text: '小6' },
      { id: 'grade-btn-chu1', text: '中1' },
      { id: 'grade-btn-chu2', text: '中2' },
      { id: 'grade-btn-chu3', text: '中3' },
    ]);
    for (const btn of gradeButtons) {
      expect(btn.text, '学年選択ボタンに不要なカッコ書きが含まれていないこと').not.toMatch(/[（(]/);
    }

    // ----------------------------------------------------------------
    // 2. 必須項目バリデーション（学年未選択 → 模試未選択での送信ブロック）
    // ----------------------------------------------------------------
    const submitBtn = page.locator('#submitApplyBtn');
    await expect(submitBtn, '初期状態（規約未同意）では送信ボタンが disabled であること').toBeDisabled();

    await page.locator('#agreeTerms').check();
    await expect(submitBtn, '規約同意後は送信ボタンが enabled になること').toBeEnabled();

    await submitBtn.click();
    await expect(page.locator('#formErrorMessage')).toBeVisible();
    await expect(page.locator('#formErrorMessageText')).toContainText('学年をお選びください');

    // ----------------------------------------------------------------
    // 3. 学年・模試・会場セレクトボックスの動的連動検証 ＆ 在籍小中学校名ラベル・プレースホルダー統一検証
    // ----------------------------------------------------------------
    const schoolLabel = page.locator('label[for="currentSchool"]');
    const schoolInput = page.locator('#currentSchool');
    const EXPECTED_SCHOOL_PLACEHOLDER = '在籍校を入力（学校名を入力すると候補が表示されます）';

    // 初期状態（学年選択前）
    await expect(schoolLabel, '初期状態でラベルが「在籍小中学校名」であること').toHaveText('在籍小中学校名');
    await expect(schoolInput, '初期状態でプレースホルダーが統一文言であること').toHaveAttribute('placeholder', EXPECTED_SCHOOL_PLACEHOLDER);

    await page.locator('#grade-btn-sho6').click();
    await expect(page.locator('#examOptionGroup')).toContainText('岡山県適性検査対策模試');
    await expect(schoolLabel, '小6選択時もラベルが「在籍小中学校名」で固定されていること').toHaveText('在籍小中学校名');
    await expect(schoolInput, '小6選択時もプレースホルダーが統一文言であること').toHaveAttribute('placeholder', EXPECTED_SCHOOL_PLACEHOLDER);

    await page.locator('#grade-btn-chu3').click();
    await expect(page.locator('#examOptionGroup')).toContainText('岡山県統一模擬試験');
    await expect(schoolLabel, '中3選択時もラベルが「在籍小中学校名」で固定されていること').toHaveText('在籍小中学校名');
    await expect(schoolInput, '中3選択時もプレースホルダーが統一文言であること').toHaveAttribute('placeholder', EXPECTED_SCHOOL_PLACEHOLDER);

    // スマホ・PCでの在籍小中学校名ヘッダーレイアウト＆プレースホルダー文字切れゼロ検証
    const schoolLayoutMetrics = await page.evaluate(() => {
      const labelEl = document.querySelector('label[for="currentSchool"]');
      const badgeEl = labelEl?.parentElement?.querySelector('span');
      const scopeEl = document.getElementById('schoolScopeContainer');
      const inputEl = document.getElementById('currentSchool');
      if (!labelEl || !badgeEl || !scopeEl || !inputEl) return null;

      const labelRect = labelEl.getBoundingClientRect();
      const badgeRect = badgeEl.getBoundingClientRect();
      const scopeRect = scopeEl.getBoundingClientRect();
      const inputRect = inputEl.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;

      const inputCs = getComputedStyle(inputEl);
      const phCs = getComputedStyle(inputEl, '::placeholder');
      const padL = parseFloat(inputCs.paddingLeft) || 0;
      const padR = parseFloat(inputCs.paddingRight) || 0;
      const availableInnerWidth = inputEl.clientWidth - padL - padR;

      const phFontSize = phCs.fontSize && parseFloat(phCs.fontSize) > 0 ? phCs.fontSize : inputCs.fontSize;
      const phFontFamily = phCs.fontFamily || inputCs.fontFamily;
      const phFontWeight = phCs.fontWeight || inputCs.fontWeight;
      const letterSpacingPx = parseFloat(phCs.letterSpacing) || 0;
      const text = inputEl.getAttribute('placeholder') || '';

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      ctx.font = `${phFontWeight} ${phFontSize} ${phFontFamily}`;
      const rawTextWidth = ctx.measureText(text).width + letterSpacingPx * Math.max(0, text.length - 1);

      return {
        vw,
        sameRow: Math.abs(labelRect.top - scopeRect.top) < 16,
        noOverlap: badgeRect.right <= scopeRect.left + 1,
        withinViewport: scopeRect.right <= vw - 8 && inputRect.right <= vw - 8,
        availableInnerWidth: Math.round(availableInnerWidth * 10) / 10,
        placeholderTextWidth: Math.round(rawTextWidth * 10) / 10,
        phFontSize,
      };
    });
    expect(schoolLayoutMetrics).not.toBeNull();
    expect(schoolLayoutMetrics.sameRow, '「在籍小中学校名」「必須」「岡山県内 / 県外・全国」が1行に美しく収まっていること').toBe(true);
    expect(schoolLayoutMetrics.noOverlap, '「必須」バッジと「岡山県内 / 県外・全国」タブが重なっていないこと').toBe(true);
    expect(schoolLayoutMetrics.withinViewport, '要素が画面幅内に収まっていること').toBe(true);
    expect(
      schoolLayoutMetrics.placeholderTextWidth,
      `プレースホルダー全文（${schoolLayoutMetrics.placeholderTextWidth}px）が入力欄内側幅（${schoolLayoutMetrics.availableInnerWidth}px）に切れずに収まっていること`
    ).toBeLessThanOrEqual(schoolLayoutMetrics.availableInnerWidth);

    // 学年選択済み・模試未選択の状態で送信すると模試選択エラーが出ること
    await submitBtn.click();
    await expect(page.locator('#formErrorMessage')).toBeVisible();
    await expect(page.locator('#formErrorMessageText')).toContainText('受験を希望する模試を1つ以上選択してください');

    const examCheckbox = page.locator('#check-r12');
    const venueSelect = page.locator('#venue-r12');
    const venueDisplay = page.locator('#venue-display-r12');

    await expect(venueSelect, '模試チェック前は会場セレクトが disabled であること').toBeDisabled();
    await examCheckbox.check();
    await expect(venueSelect, '模試チェック後は会場セレクトが enabled になること').toBeEnabled();

    // 模試カード内の申込締切表示（クレジットカード / コンビニ表記 & 「クレカ」略称の排除）
    const deadlineBlock = page.locator('#card-r12').locator('text=申込締切：').locator('..');
    await expect(deadlineBlock).toContainText('・クレジットカード：');
    await expect(deadlineBlock).toContainText('・コンビニ：');
    await expect(deadlineBlock).not.toContainText('・クレカ：');

    const venueOptions = await venueSelect.locator('option:not([disabled])').evaluateAll((opts) =>
      opts.map((o) => ({ value: o.value, label: o.textContent.trim() }))
    );
    expect(venueOptions.length, '会場選択肢が複数存在すること').toBeGreaterThanOrEqual(3);
    expect(venueOptions.map((v) => v.value)).toEqual(expect.arrayContaining(['venue_okayama', 'venue_tsuyama', 'home']));

    await venueSelect.selectOption('venue_okayama');
    await expect(venueDisplay).toContainText('岡山会場（山陽学園中学校・高等学校）');
    await expect(page.locator('#summarySelectedCount')).toHaveText('1回分選択中');
    await expect(page.locator('#summaryTotalAmount')).toHaveText('¥5,500');

    // 模試選択済み・受験生氏名未入力でのバリデーション確認
    await submitBtn.click();
    await expect(page.locator('#formErrorMessage')).toBeVisible();
    await expect(page.locator('#formErrorMessageText')).toContainText('生徒氏名（漢字）を入力してください');

    // ----------------------------------------------------------------
    // 4. 支払い方法（コンビニ決済 / クレジットカード決済）選択UIの動的検証
    // ----------------------------------------------------------------
    const konbiniRadio = page.locator('input[name="payment_method"][value="convenience_store"]');
    const cardRadio = page.locator('input[name="payment_method"][value="credit_card"]');

    await konbiniRadio.check();
    await expect(page.locator('#convenienceWarningPanel')).toBeVisible();
    await expect(page.locator('#convenienceAgreeContainer')).toBeVisible();
    await expect(submitBtn, 'コンビニ決済選択時は期限同意チェックまで送信ボタンが disabled になること').toBeDisabled();

    await page.locator('#agreeConvenienceTerms').check();
    await expect(submitBtn, 'コンビニ期限同意チェック後は送信ボタンが enabled になること').toBeEnabled();

    await cardRadio.check();
    await expect(page.locator('#convenienceWarningPanel')).toBeHidden();
    await expect(page.locator('#convenienceAgreeContainer')).toBeHidden();
    await expect(page.locator('#summaryPaymentMethod')).toContainText('クレジットカード決済');
    await expect(submitBtn).toBeEnabled();

    // ----------------------------------------------------------------
    // 5. パターンA：会場受験 × クレジットカード決済の送信 → 完了画面（/apply/success）視認性検査
    // ----------------------------------------------------------------
    await page.locator('#studentLastName').fill('岡山');
    await page.locator('#studentFirstName').fill('太郎');
    await page.locator('#studentKanaLastName').fill('オカヤマ');
    await page.locator('#studentKanaFirstName').fill('タロウ');
    await page.locator('input[name="gender"][value="male"]').check();
    await page.locator('#currentSchool').fill('岡山市立操南中学校');

    await page.locator('#parentLastName').fill('岡山');
    await page.locator('#parentFirstName').fill('花子');
    await page.locator('#parentKanaLastName').fill('オカヤマ');
    await page.locator('#parentKanaFirstName').fill('ハナコ');
    await page.locator('#parentEmail').fill('apply-test@example.com');
    await page.locator('#parentEmailConfirm').fill('apply-test@example.com');
    await page.locator('#parentTel').fill('09012345678');
    await page.locator('#addressLine2').fill('1丁目5-1');
    await page.locator('#addressLine3').fill('岡山教育ビル 3F');
    await page.locator('#remarks').fill('会場受験×カード決済のE2Eテスト送信です。');

    // ----------------------------------------------------------------
    // 4-2. 郵便番号：「住所自動入力」ボタン廃止 ＆ 自動補完・バリデーションガード検証
    // ----------------------------------------------------------------
    const postalInput = page.locator('#postalCode');
    const postalMsg = page.locator('#postalMsg');
    const addr1Input = page.locator('#addressLine1');

    await expect(page.locator('#btnSearchAddress'), '「住所自動入力」ボタンが削除されていること').toHaveCount(0);
    await expect(page.locator('#postalCodeHint')).toContainText('7桁入力で住所が自動入力されます（ハイフンなし）');

    // (a) 7桁未満（6桁）でフォーカスが外れた（blurした）場合の即時エラー表示 ＆ 送信ブロック
    await postalInput.fill('700082');
    await postalInput.blur();
    await expect(postalMsg).toBeVisible();
    await expect(postalMsg).toHaveText('郵便番号は7桁で入力してください（現在6桁です）');

    await addr1Input.fill('岡山県岡山市北区表町');
    await submitBtn.click();
    await expect(page.locator('#formErrorMessage')).toBeVisible();
    await expect(page.locator('#formErrorMessageText')).toContainText('郵便番号が正しくないか、ご住所と一致していません');

    // (b) 7桁入力されたが実在しない郵便番号の場合の即時警告 ＆ 手入力送信ブロック
    await postalInput.fill('0000000');
    await expect(postalMsg).toBeVisible();
    await expect(postalMsg).toHaveText('該当する住所が見つかりません。郵便番号にお間違いがないかご確認ください');

    await addr1Input.fill('岡山県岡山市北区表町');
    await submitBtn.click();
    await expect(page.locator('#formErrorMessage')).toBeVisible();
    await expect(page.locator('#formErrorMessageText')).toContainText('郵便番号が正しくないか、ご住所と一致していません');

    // (c) 全角数字・ハイフン入力時の半角数字7桁への自動正規化 ＆ ボタンなし自動補完
    await addr1Input.fill('');
    await postalInput.fill('７００ー０８２２');
    await expect(postalInput, '全角数字・ハイフンが自動で半角数字7桁のみに正規化されること').toHaveValue('7000822');
    await expect(addr1Input, '7桁入力時点で自動的に住所が補完されること').toHaveValue('岡山県岡山市北区表町');

    // (d) 郵便番号の地域（岡山県岡山市北区）と手入力の都道府県・市区町村が不一致の場合の送信ブロック
    await addr1Input.fill('東京都千代田区千代田');
    await submitBtn.click();
    await expect(page.locator('#formErrorMessage')).toBeVisible();
    await expect(page.locator('#formErrorMessageText')).toContainText('郵便番号が正しくないか、ご住所と一致していません');

    // 正しい住所に戻して送信前の学校名ガード・住所重複クレンジングを実ブラウザ検証
    await postalInput.fill('7000822');
    await addr1Input.fill('岡山県岡山市北区表町');

    // (e) 在籍校欄のオートフィル誤認防止属性とバリデーション・誤爆復元ガード検証
    await expect(schoolInput).toHaveAttribute('autocomplete', 'off');
    await expect(schoolInput).toHaveAttribute('data-1p-ignore', 'true');
    await expect(schoolInput).toHaveAttribute('data-lpignore', 'true');
    await expect(schoolInput).toHaveAttribute('data-bwignore', 'true');
    await expect(schoolInput).toHaveAttribute('data-form-type', 'other');

    // 保護者名と一致する文字列およびフルネーム部分一致文字列でブロックされること
    await schoolInput.fill('花子');
    await submitBtn.click();
    await expect(page.locator('#formErrorMessage')).toBeVisible();
    await expect(page.locator('#formErrorMessageText')).toContainText('在籍校欄にお名前が入力されています。在籍されている小・中学校名をご入力ください。');
    await expect(page.locator('#currentSchoolError')).toBeVisible();

    // 学校キーワード欠落（2〜5文字：「操山」）および単独語（「中学生」）がブロックされること
    await schoolInput.fill('操山');
    await schoolInput.blur();
    await expect(page.locator('#currentSchoolError')).toBeVisible();
    await expect(page.locator('#currentSchoolError')).toContainText('学校名（「〇〇中学校」「〇〇小学校」「〇〇学園」など）を正しくご入力ください。');

    await schoolInput.fill('中学生');
    await schoolInput.blur();
    await expect(page.locator('#currentSchoolError')).toBeVisible();
    await expect(page.locator('#currentSchoolError')).toContainText('学校名が入力されていません');

    // 先頭校名ありの末尾「中学生」は blur 時に無言で「中学校」へ自動正規化され、エラーが出ないこと
    await schoolInput.fill('京山中学生');
    await schoolInput.blur();
    await expect(schoolInput, 'blur時に末尾「中学生」が「中学校」へ無言自動正規化されること').toHaveValue('京山中学校');
    await expect(page.locator('#currentSchoolError')).toBeHidden();

    // 学校キーワードを含む略称（「操山中」）はエラーにならず許容され、
    // その後オートフィル誤爆（保護者名・フルネーム部分一致）が起きた際も直前の有効入力「操山中」へ自動復元されること
    await schoolInput.fill('操山中');
    await schoolInput.blur();
    await expect(page.locator('#currentSchoolError')).toBeHidden();
    await page.evaluate(() => {
      const s = document.getElementById('currentSchool');
      const p = document.getElementById('parentFirstName');
      if (s && p) {
        s.value = '花子';
        p.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await expect(schoolInput, 'オートフィル誤爆時は直前の有効な略称（「操山中」）へ自動復元されること').toHaveValue('操山中');

    await page.evaluate(() => {
      const s = document.getElementById('currentSchool');
      const p = document.getElementById('parentFirstName');
      if (s && p) {
        s.value = '田花子';
        p.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await expect(schoolInput, 'フルネーム部分一致のオートフィル誤爆時も「操山中」へ自動復元されること').toHaveValue('操山中');

    // テスト送信用の正式学校名に戻す
    await schoolInput.fill('岡山市立操南中学校');
    await schoolInput.blur();
    await expect(page.locator('#currentSchoolError')).toBeHidden();

    // (f) 「丁目・番地・号」欄への重複町名入力が blur 時に整理され、送信ペイロードの addr1 に重複が残らないこと
    const addr2Input = page.locator('#addressLine2');
    await addr2Input.fill('表町1丁目5-1');
    await addr2Input.blur();
    await expect(addr2Input, '重複していた先頭町名が自動で整理されること').toHaveValue('1丁目5-1');

    await Promise.all([
      page.waitForURL(/\/apply\/success/, { waitUntil: 'domcontentloaded', timeout: 15000 }),
      submitBtn.click(),
    ]);
    await page.evaluate(() => document.fonts?.ready).catch(() => {});

    const successHeading = page.locator('main h1');
    const successLead = page.locator('main h1 + p');
    const successScheduleHeading = page.locator('main h2');
    const backHomeBtn = page.locator('main a[href="/index.html"]').first();
    const scheduleBtn = page.locator('main a[href="/index.html#schedule-table"]');
    const konbiniNoticeBox = page.locator('#convenienceStoreNotice');

    await expect(successHeading).toHaveText('お申し込みを受け付けました');
    await expect(successLead).toContainText('岡山県統一模擬試験（おかもし）へのお申し込み、誠にありがとうございます。');
    await expect(successLead).toContainText('ご入力いただいたメールアドレス宛に、お申し込み完了通知メールをお送りいたしました。');
    await expect(page.locator('main')).toContainText('受信設定（info@okayama-moshi.com からの受信許可）');
    await expect(page.locator('main')).not.toContainText('@chuoh-kyouiku.co.jp');
    await expect(backHomeBtn).toContainText('トップページへ戻る');
    await expect(scheduleBtn, '「年間日程を確認する」ボタンが削除されていること').toHaveCount(0);
    await expect(konbiniNoticeBox, 'カード決済完了時はコンビニ決済案内ボックスが非表示であること').toBeHidden();

    await verifyReadableStyle(successHeading, '申込完了画面(カード)の見出し(h1)');
    await verifyReadableStyle(successLead, '申込完了画面(カード)のリード本文');
    await verifyReadableStyle(successScheduleHeading, '申込完了画面(カード)のスケジュール見出し(h2)');
    await verifyReadableStyle(backHomeBtn, '申込完了画面(カード)の「トップページへ戻る」ボタン');

    expect(checkoutRequests.length).toBe(1);
    expect(checkoutRequests[0].grade).toBe('中学3年生');
    expect(checkoutRequests[0].payment_method).toBe('card');
    expect(checkoutRequests[0].venue_name).toContain('岡山会場');
    expect(checkoutRequests[0].addr1).toBe('表町 1丁目5-1');
    expect(checkoutRequests[0].addr1).not.toContain('表町 表町');
    await expect.poll(() => applyRequests.length, { timeout: 5000 }).toBe(1);
    expect(applyRequests[0].session_id).toBe('cs_test_e2e_apply_001');

    // ----------------------------------------------------------------
    // 6. パターンB：自宅受験 × コンビニ決済の送信 → 完了画面（コンビニ案内ボックス含む）視認性検査
    // ----------------------------------------------------------------
    await page.goto('/apply/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => document.fonts?.ready).catch(() => {});

    await page.locator('#grade-btn-sho6').click();
    await page.locator('#check-r12').check();
    await page.locator('#venue-r12').selectOption('home');
    await expect(page.locator('#venue-display-r12')).toContainText('自宅受験');

    // 個人情報は localStorage 自動復元で入っているが、メールアドレス等を入力・確認してコンビニ決済を選択
    await page.locator('#parentEmail').fill('apply-konbini@example.com');
    await page.locator('#parentEmailConfirm').fill('apply-konbini@example.com');
    await page.locator('input[name="payment_method"][value="convenience_store"]').check();
    await expect(page.locator('#convenienceWarningPanel')).toBeVisible();
    await page.locator('#agreeTerms').check();
    await page.locator('#agreeConvenienceTerms').check();
    await expect(submitBtn).toBeEnabled();

    await Promise.all([
      page.waitForURL(/\/apply\/success/, { waitUntil: 'domcontentloaded', timeout: 15000 }),
      submitBtn.click(),
    ]);
    await page.evaluate(() => document.fonts?.ready).catch(() => {});

    await expect(successHeading).toHaveText('お申し込みを受け付けました');
    await expect(
      successLead,
      '適性検査模試申込時はリード文が「岡山県適性検査対策模試」に動的に切り替わること'
    ).toContainText('岡山県適性検査対策模試へのお申し込み、誠にありがとうございます。');
    await expect(konbiniNoticeBox, 'コンビニ決済時は完了画面にコンビニ決済案内ボックスが表示されること').toBeVisible();
    await verifyReadableStyle(konbiniNoticeBox.locator('span').nth(1), '申込完了画面(コンビニ)の案内見出し');
    await verifyReadableStyle(konbiniNoticeBox.locator('p'), '申込完了画面(コンビニ)の案内本文');

    expect(checkoutRequests.length).toBe(2);
    expect(checkoutRequests[1].grade).toBe('小学6年生');
    expect(checkoutRequests[1].payment_method).toBe('konbini');
    expect(checkoutRequests[1].venue_name).toContain('自宅受験');
    await expect.poll(() => applyRequests.length, { timeout: 5000 }).toBe(2);
    expect(applyRequests[1].session_id).toBe('cs_test_e2e_apply_002');

    expect(errors, 'お申し込み操作・完了画面遷移中に pageerror / console.error が発生しています').toEqual([]);
  }
);

// ---- [2] 内部リンク切れ検査（全ページの href / src を収集して HTTP ステータスを確認）
test('内部リンク切れゼロ', async ({ request }, testInfo) => {
  test.skip(testInfo.project.name !== 'pc-1280', 'PCプロジェクトのみで実行');
  test.skip(ACTIVE_PAGES.length === 0, 'ページ検査対象なし');
  const targets = new Map([['/favicon.ico', '/']]);
  for (const pg of ACTIVE_PAGES) {
    const resp = await request.get(pg.path);
    const basePath = new URL(resp.url()).pathname; // /contact → /contact/ のようなリダイレクト後のURLを基準に相対リンクを解決
    const html = await resp.text();
    const cleaned = html.replace(/<script[\s\S]*?<\/script>/gi, '');
    for (const m of cleaned.matchAll(/\s(?:href|src)="([^"#]+)(?:#[^"]*)?"/g)) {
      const u = m[1].trim();
      if (!u || /^(https?:|mailto:|tel:|data:|javascript:|\/\/)/i.test(u) || u.includes('${')) continue;
      const abs = new URL(u, `http://x${basePath}`).pathname;
      if (abs.startsWith('/api/')) continue;
      if (!targets.has(abs)) targets.set(abs, pg.path);
    }
  }
  const brokenLinks = [];
  for (const [p, from] of targets) {
    const r = await request.get(p, { maxRedirects: 5 });
    if (r.status() >= 400) brokenLinks.push(`${p} (${r.status()}) ← ${from}`);
  }
  expect(brokenLinks, `リンク切れ（全 ${targets.size} 件中）`).toEqual([]);
});

// ---- 旧サイト（旧WordPress等）URLの意味一致301リダイレクト＆404.html GA4計測後トップページ(/)遷移検査
test('旧サイトURLの適正301リダイレクト＆未定義URLからGA4計測後のトップページ(/)遷移', async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'pc-1280', 'PCプロジェクトのみで実行');

  // 1. _redirects に定義された旧URLが意味の一致する現行ページへ 301 リダイレクトされること
  const semanticRedirectRules = [
    { from: '/school-list', to: '/schools.html' },
    { from: '/school-list/try-hirajima', to: '/schools.html' },
    { from: '/topics', to: '/news.html' },
    { from: '/topics/spring-info', to: '/news.html' },
    { from: '/information', to: '/news.html' },
    { from: '/information/detail', to: '/news.html' },
    { from: '/archives/123', to: '/news.html' },
    { from: '/archive/123', to: '/news.html' },
    { from: '/category/news/', to: '/news.html' },
    { from: '/tag/exam/', to: '/news.html' },
    { from: '/2018/04/legacy/', to: '/news.html' },
    { from: '/2024/05/old-post/', to: '/news.html' },
    { from: '/2026/01/post/', to: '/news.html' },
    { from: '/guideline', to: '/#schedule-selector' },
    { from: '/guideline/c3', to: '/#schedule-selector' },
    { from: '/outline/', to: '/#schedule-selector' },
    { from: '/venue', to: '/#schedule-selector' },
    { from: '/venue/okayama', to: '/#schedule-selector' },
    { from: '/faq', to: '/#faq' },
    { from: '/faq/exam', to: '/#faq' },
    { from: '/wp-admin/', to: '/' },
    { from: '/wp-login.php', to: '/' },
    { from: '/feed/', to: '/' },
    { from: '/touitsu-moshi/', to: '/' },
    { from: '/tekisei-moshi/', to: '/' },
    { from: '/test-touitsu/', to: '/' },
    { from: '/touitsu_tag/junior-3/', to: '/' },
    { from: '/touitsu_tag/junior-2/', to: '/' },
  ];
  for (const rule of semanticRedirectRules) {
    const res = await request.get(rule.from, { maxRedirects: 0 });
    expect(res.status(), `${rule.from} が 301 リダイレクトを返すこと`).toBe(301);
    expect(res.headers()['location'], `${rule.from} の Location ヘッダーが ${rule.to} であること`).toBe(rule.to);
  }

  // 1-2. 旧お問い合わせパスが現行のお問い合わせ窓口へ 301 リダイレクトされ、現役ルートは 200 を返すこと
  const legacyContactRedirects = [
    { from: '/contact/juku/', to: '/contact/organization' },
    { from: '/contact/school/', to: '/contact/organization' },
    { from: '/contact/individual/confirm', to: '/contact/individual' },
    { from: '/inquiry/', to: '/contact/' },
  ];
  for (const rule of legacyContactRedirects) {
    const res = await request.get(rule.from, { maxRedirects: 0 });
    expect(res.status(), `${rule.from} が 301 リダイレクトを返すこと`).toBe(301);
    expect(res.headers()['location'], `${rule.from} の Location が ${rule.to} であること`).toBe(rule.to);
  }
  const activeIndivRes = await request.get('/contact/individual/', { maxRedirects: 0 });
  expect(activeIndivRes.status(), '現役の /contact/individual/ がリダイレクトされず 200 を返すこと').toBe(200);
  const activeNewsRes = await request.get('/news/', { maxRedirects: 0 });
  expect(activeNewsRes.status(), '現役の /news/ がリダイレクトされず 200 を返すこと').toBe(200);
  const activeColumnRes = await request.get('/news/column/', { maxRedirects: 0 });
  expect(activeColumnRes.status(), '現役の /news/column/ がリダイレクトされず 200 を返すこと').toBe(200);

  // 2. 404.html の中身に 0秒即時転送がなく、GA4ビーコン計測＆ ?from_404= 引き継ぎ遷移が含まれていること
  const notFoundRes = await request.get('/non-existent-legacy-page-xyz', { maxRedirects: 0 });
  expect(notFoundRes.status(), '未定義URLのHTTPステータスは404であること').toBe(404);
  const notFoundHtml = await notFoundRes.text();
  expect(notFoundHtml).not.toContain('<meta http-equiv="refresh" content="0; url=/">');
  expect(notFoundHtml).toContain('GT-NBJ63L9J');
  expect(notFoundHtml).toContain('from_404=');
  expect(notFoundHtml).toContain('公式サイトをリニューアルしました。トップページへ移動します…');

  // 3. 実ブラウザで存在しない旧URLにアクセスした際、GA4送信待機(~1.2秒)後に /?from_404=... へ自動遷移すること
  await setupPage(page);
  await page.goto('/old-unknown-bookmark-url-12345', { waitUntil: 'domcontentloaded' });
  await page.waitForURL((u) => u.pathname === '/' && u.searchParams.get('from_404') === '/old-unknown-bookmark-url-12345', { timeout: 5000 });
  const finalUrl = new URL(page.url());
  expect(finalUrl.pathname).toBe('/');
  expect(finalUrl.searchParams.get('from_404')).toBe('/old-unknown-bookmark-url-12345');
});

// ---- GA4計測タグ即時asyncロード＆ページ表示から1秒以内の /g/collect ビーコン送信検証
test('GA4計測タグ即時ロード＆1秒以内の/g/collect送信検証（CSPブロックなし）', async ({ page, request }, testInfo) => {
  test.skip(testInfo.project.name !== 'pc-1280', 'PCプロジェクトのみで実行');

  // 1. 主要HTMLすべてに標準 gtag('config', 'GT-NBJ63L9J') 即時キュー＋FV描画直後ロードがあり、preconnect厳選・不要パラメータ/旧遅延ロードが残っていないこと
  for (const p of ['/', '/apply', '/schools.html', '/news.html', '/contact/']) {
    const res = await request.get(p);
    expect(res.status(), `${p} が 200 を返すこと`).toBe(200);
    const html = await res.text();
    expect(html, `${p} に標準 gtag('config', 'GT-NBJ63L9J') の即時キュー登録があること`).toContain("gtag('config', 'GT-NBJ63L9J');");
    expect(html, `${p} に FV描画直後ロード関数 injectGtagScript があること`).toContain('function injectGtagScript()');
    expect(html, `${p} に GT-NBJ63L9J スクリプトURL設定があること`).toContain('https://www.googletagmanager.com/gtag/js?id=GT-NBJ63L9J');
    expect(html, `${p} にLCP競合する直接async scriptタグがないこと`).not.toContain('<script async src="https://www.googletagmanager.com/gtag/js?id=GT-NBJ63L9J"></script>');
    expect(html, `${p} に不要な googletagmanager/google-analytics preconnect が残っていないこと`).not.toMatch(/rel="preconnect"[^>]*google(tagmanager|analytics)/);
    expect((html.match(/rel="preconnect"/g) || []).length, `${p} の preconnect が 2 個以下であること`).toBeLessThanOrEqual(2);
    expect(html, `${p} に不要な transport_type 指定が残っていないこと`).not.toContain('transport_type');
    expect(html, `${p} に旧遅延 loadGtag/loadAnalytics が残っていないこと`).not.toMatch(/function\s+(loadGtag|loadAnalytics)\s*\(/);
  }

  // 2. 本番同等CSPヘッダー下でページを開き、操作なしで1秒以内に /g/collect が送信され HTTP 200/204 が返ること
  const GA_ALLOW_HOSTS = new Set([...ALLOW_HOSTS, 'www.googletagmanager.com', 'www.google-analytics.com', 'analytics.google.com']);
  const cspViolations = [];
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push({ directive: e.violatedDirective, blockedURI: e.blockedURI });
    });
  });

  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const local = url.hostname === '127.0.0.1' || (process.env.QG_BASE_URL && url.origin === new URL(process.env.QG_BASE_URL).origin);
    if (local && url.pathname.startsWith('/api/') && !process.env.QG_BASE_URL) {
      if (url.pathname.startsWith('/api/exam-guides')) return route.fulfill({ json: examGuidesFixture });
      if (url.pathname.startsWith('/api/cram-schools')) return route.fulfill({ json: cramSchoolsFixture });
      return route.fulfill({ json: { success: true, results: [], schools: [] } });
    }
    if (local || GA_ALLOW_HOSTS.has(url.hostname) || url.protocol === 'data:') return route.continue();
    return route.abort('blockedbyclient');
  });

  const collectRequests = [];
  const collectResponses = [];
  const navStart = Date.now();

  page.on('request', (req) => {
    if (/google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/.test(req.url())) {
      collectRequests.push({ url: req.url(), ms: Date.now() - navStart });
    }
  });
  page.on('response', (res) => {
    if (/google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/.test(res.url())) {
      collectResponses.push({ url: res.url(), status: res.status(), ms: Date.now() - navStart });
    }
  });

  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await expect
    .poll(() => collectResponses.length, { timeout: 4000, message: 'GA4 /g/collect レスポンスを受信すること' })
    .toBeGreaterThan(0);

  const violations = await page.evaluate(() => window.__cspViolations || []);
  cspViolations.push(...violations);

  expect(cspViolations, 'CSP違反が発生していないこと').toEqual([]);
  expect(collectRequests[0].ms, `GA4 /g/collect がページ表示開始から1秒以内に送信されること (${collectRequests[0].ms}ms)`).toBeLessThanOrEqual(1000);
  expect(collectRequests[0].url).toContain('tid=G-QCFQWJHMQD');
  expect(collectRequests[0].url).toContain('en=page_view');
  expect(collectRequests[0].url, 'GA4 /g/collect に不要な ep.transport_type が含まれないこと').not.toContain('ep.transport_type');
  expect([200, 204]).toContain(collectResponses[0].status);
});

// ---- モバイル(4x CPUスロットリング) 初期描画LCP/TBTハードゲート＆GA4 /g/collect送信検証
test('モバイル(4x CPUスロットリング) 初期描画LCP/TBTハードゲート＆GA4 /g/collect送信検証', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'sp-375', 'SPプロジェクトのみで実行');

  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });

  await page.addInitScript(() => {
    window.__perf = { lcp: 0, lcpSrc: '', longTasks: [] };
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__perf.lcp = e.startTime;
          window.__perf.lcpSrc = e.element ? (e.element.currentSrc || e.element.getAttribute('src') || '') : '';
        }
      }).observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {}
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          window.__perf.longTasks.push({ start: Math.round(e.startTime), duration: Math.round(e.duration) });
        }
      }).observe({ type: 'longtask', buffered: true });
    } catch {}
  });

  const GA_ALLOW_HOSTS = new Set([...ALLOW_HOSTS, 'www.googletagmanager.com', 'www.google-analytics.com', 'analytics.google.com']);
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const local = url.hostname === '127.0.0.1' || (process.env.QG_BASE_URL && url.origin === new URL(process.env.QG_BASE_URL).origin);
    if (local && url.pathname.startsWith('/api/') && !process.env.QG_BASE_URL) {
      if (url.pathname.startsWith('/api/exam-guides')) return route.fulfill({ json: examGuidesFixture });
      if (url.pathname.startsWith('/api/cram-schools')) return route.fulfill({ json: cramSchoolsFixture });
      return route.fulfill({ json: { success: true, results: [], schools: [] } });
    }
    if (local || GA_ALLOW_HOSTS.has(url.hostname) || url.protocol === 'data:') return route.continue();
    return route.abort('blockedbyclient');
  });

  const collectRequests = [];
  const collectResponses = [];
  page.on('request', (req) => {
    if (/google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/.test(req.url())) {
      collectRequests.push({ url: req.url() });
    }
  });
  page.on('response', (res) => {
    if (/google-analytics\.com\/g\/collect|analytics\.google\.com\/g\/collect/.test(res.url())) {
      collectResponses.push({ url: res.url(), status: res.status() });
    }
  });

  await page.goto('/', { waitUntil: 'load' });
  await expect
    .poll(() => collectResponses.length, { timeout: 5000, message: '4x CPUスロットリング下でGA4 /g/collectレスポンスを受信すること' })
    .toBeGreaterThan(0);
  await page.waitForTimeout(800);

  const perf = await page.evaluate(() => {
    const tbt = (window.__perf.longTasks || []).reduce((sum, t) => sum + Math.max(0, t.duration - 50), 0);
    return {
      lcp: Math.round(window.__perf.lcp || 0),
      lcpSrc: window.__perf.lcpSrc || '',
      tbt: Math.round(tbt),
      longTasks: window.__perf.longTasks || [],
    };
  });

  expect(perf.lcp, 'LCP が計測されていること').toBeGreaterThan(0);
  expect(perf.lcp, `4x CPUスロットリング下のモバイルLCPが2500ms以下であること (${perf.lcp}ms)`).toBeLessThanOrEqual(2500);
  expect(perf.lcpSrc, `LCP要素がスマホ用ヒーロー画像(hero-main-sp)であること (${perf.lcpSrc})`).toContain('hero-main-sp');
  expect(perf.tbt, `4x CPUスロットリング下のTBTが250ms以下であること (${perf.tbt}ms)`).toBeLessThanOrEqual(250);
  expect(collectRequests[0].url).toContain('tid=G-QCFQWJHMQD');
  expect(collectRequests[0].url).toContain('en=page_view');
  expect(collectRequests[0].url).not.toContain('ep.transport_type');
  expect([200, 204]).toContain(collectResponses[0].status);
});
