/**
 * venue-format.js
 * 実施日程・会場表示の共通ヘルパー（index.html / lp/index.html で共用）
 *
 * - escapeHtml: スプレッドシート由来のテキストを安全に innerHTML へ挿入する
 * - formatVenuePlaceHtml: 会場名のセル内改行（\n）を保持し、「※」以降の注釈を
 *   0.85em・text-slate-500 の控えめなスタイルで本体と分けて表示する
 *   （1行省略 truncate / ellipsis は使わない：DESIGN ルール）
 */
(function (global) {
  'use strict';

  function escapeHtml(str) {
    if (str === null || str === undefined || str === '') return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatVenuePlaceHtml(placeText) {
    if (!placeText) return '';
    const text = String(placeText).trim();
    if (!text) return '';

    const noteClass = 'text-slate-500 font-normal leading-relaxed break-words whitespace-pre-line';
    const noteIdx = text.indexOf('※');
    if (noteIdx === -1) {
      return `<div class="break-words whitespace-pre-line">${escapeHtml(text)}</div>`;
    }

    const mainPart = text.substring(0, noteIdx).trim();
    const notePart = text.substring(noteIdx).trim();

    if (!mainPart) {
      return `<div class="${noteClass}" style="font-size: 0.85em;">${escapeHtml(notePart)}</div>`;
    }

    return `<div class="break-words whitespace-pre-line">${escapeHtml(mainPart)}</div>` +
      `<div class="${noteClass} mt-0.5" style="font-size: 0.85em;">${escapeHtml(notePart)}</div>`;
  }

  function normalizeAnnouncementText(raw) {
    if (raw === null || raw === undefined) return '';
    const normalized = String(raw)
      .replace(/\r\n?/g, '\n')
      .replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
    return normalized;
  }

  const URGENT_TAG_RE = /[【\[\［\{\｛][\s\u3000]*(?:重要|緊急)[\s\u3000]*[】\]\］\}\｝]/;
  const LEADING_URGENT_TAG_RE = /^(?:[【\[\［\{\｛][\s\u3000]*(?:重要|緊急)[\s\u3000]*[】\]\］\}\｝][\s\u3000]*)+/;

  function isUrgentAnnouncement(text) {
    if (!text) return false;
    return URGENT_TAG_RE.test(text);
  }

  function resolvePreviewAnnouncement(raw, gradeCode, monthNum) {
    try {
      const host = (global.location && global.location.hostname ? global.location.hostname : '').toLowerCase();
      const isPreviewHost = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.pages.dev');
      if (isPreviewHost && global.location && global.location.search) {
        const mode = new URLSearchParams(global.location.search).get('preview_announcement');
        const month = Number(monthNum);
        const isJunior = gradeCode === 'c3' || gradeCode === 'c2' || gradeCode === 'c1';

        if (mode === 'normal' && isJunior && month === 12) {
          return '12月号のお申し込み\nコンビニ決済は12/11(金)まで\nクレジットカード決済は12/14(月)まで\nです。';
        }
        if (mode === 'urgent' && ((isJunior && month === 12) || (gradeCode === 'p6' && month === 10))) {
          return '【重要】1/10(日) 会場実施のお知らせ\n降雪により次のようにいたします。\n津山会場 実施いたしません。\n岡山会場、倉敷会場は予定通り実施いたします。\nお気をつけてご来場ください。';
        }
      }
    } catch (_) {
      /* noop */
    }

    return normalizeAnnouncementText(raw);
  }

  function renderAnnouncementBanner(rawText, options) {
    const opts = options || {};
    const containerId = opts.containerId || 'card-announcement';
    const badgeId = opts.badgeId || 'card-announcement-badge';
    const titleId = opts.titleId || 'card-announcement-title';
    const bodyId = opts.bodyId || 'card-announcement-body';

    const el = document.getElementById(containerId);
    const badgeEl = document.getElementById(badgeId);
    const titleEl = document.getElementById(titleId);
    const bodyEl = document.getElementById(bodyId);
    if (!el || !badgeEl || !titleEl || !bodyEl) return;

    const text = resolvePreviewAnnouncement(rawText, opts.gradeCode, opts.monthNum);
    if (!text) {
      el.className = 'hidden';
      el.removeAttribute('data-announcement-level');
      badgeEl.textContent = '';
      titleEl.textContent = '';
      bodyEl.textContent = '';
      bodyEl.classList.add('hidden');
      return;
    }

    const urgent = isUrgentAnnouncement(text);
    const lines = text.split('\n');
    const firstLine = (lines[0] || '').trim();
    let restLines = lines.slice(1).join('\n').replace(/^\n+/, '');

    const badgeLabel = urgent ? '重要' : 'お知らせ';

    let displayTitle = firstLine;
    if (urgent) {
      const stripped = firstLine.replace(LEADING_URGENT_TAG_RE, '').trim();
      if (stripped) {
        displayTitle = stripped;
      } else if (restLines) {
        const restParts = restLines.split('\n');
        displayTitle = (restParts[0] || '').trim();
        restLines = restParts.slice(1).join('\n').replace(/^\n+/, '');
      }
    }

    el.className = urgent
      ? 'exam-announcement exam-announcement--urgent mb-3.5 sm:mb-4 px-3.5 py-3 sm:px-4 sm:py-3.5'
      : 'exam-announcement exam-announcement--normal mb-3.5 sm:mb-4 px-3.5 py-3 sm:px-4 sm:py-3.5';
    el.setAttribute('role', urgent ? 'alert' : 'status');
    el.setAttribute('aria-live', urgent ? 'assertive' : 'polite');
    el.setAttribute('data-announcement-level', urgent ? 'urgent' : 'normal');

    badgeEl.textContent = badgeLabel;
    titleEl.textContent = displayTitle;

    if (restLines) {
      bodyEl.textContent = restLines;
      bodyEl.classList.remove('hidden');
    } else {
      bodyEl.textContent = '';
      bodyEl.classList.add('hidden');
    }
  }

  global.escapeHtml = escapeHtml;
  global.formatVenuePlaceHtml = formatVenuePlaceHtml;
  global.normalizeAnnouncementText = normalizeAnnouncementText;
  global.isUrgentAnnouncement = isUrgentAnnouncement;
  global.resolvePreviewAnnouncement = resolvePreviewAnnouncement;
  global.renderAnnouncementBanner = renderAnnouncementBanner;
})(window);
