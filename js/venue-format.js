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

  function isUrgentAnnouncement(text) {
    if (!text) return false;
    return text.indexOf('【緊急】') !== -1 || text.indexOf('【重要】') !== -1;
  }

  function resolvePreviewAnnouncement(raw, gradeCode, monthNum) {
    const actual = normalizeAnnouncementText(raw);
    if (actual) return actual;

    try {
      const host = (global.location && global.location.hostname ? global.location.hostname : '').toLowerCase();
      const isPreviewHost = host === 'localhost' || host === '127.0.0.1' || host.endsWith('.pages.dev');
      if (!isPreviewHost || !global.location || !global.location.search) return '';

      const mode = new URLSearchParams(global.location.search).get('preview_announcement');
      if (!mode) return '';

      const month = Number(monthNum);
      const isJunior = gradeCode === 'c3' || gradeCode === 'c2' || gradeCode === 'c1';

      if (mode === 'normal' && isJunior && month === 12) {
        return '12月号のお申し込み\nコンビニ決済は12/11(金)まで\nクレジットカード決済は12/14(月)まで\nです。';
      }
      if (mode === 'urgent' && ((isJunior && month === 12) || (gradeCode === 'p6' && month === 10))) {
        return '【重要】1/10(日) 会場実施のお知らせ\n降雪により次のようにいたします。\n津山会場 実施いたしません。\n岡山会場、倉敷会場は予定通り実施いたします。\nお気をつけてご来場ください。';
      }
    } catch (_) {
      /* noop */
    }
    return '';
  }

  function renderAnnouncementBanner(rawText, options) {
    const opts = options || {};
    const containerId = opts.containerId || 'card-announcement';
    const iconId = opts.iconId || 'card-announcement-icon';
    const textId = opts.textId || 'card-announcement-text';

    const el = document.getElementById(containerId);
    const textEl = document.getElementById(textId);
    if (!el || !textEl) return;

    const text = resolvePreviewAnnouncement(rawText, opts.gradeCode, opts.monthNum);
    if (!text) {
      el.classList.add('hidden');
      el.removeAttribute('data-announcement-level');
      textEl.textContent = '';
      return;
    }

    const urgent = isUrgentAnnouncement(text);
    const iconEl = document.getElementById(iconId);

    el.className = urgent
      ? 'mb-4 rounded-lg border border-rose-200 border-l-4 border-l-rose-600 bg-rose-50 px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-2xs'
      : 'mb-4 rounded-lg border border-[#ead6c0] border-l-4 border-l-amber-600 bg-[#fbf2e7] px-3.5 py-2.5 sm:px-4 sm:py-3 shadow-2xs';
    el.setAttribute('role', urgent ? 'alert' : 'status');
    el.setAttribute('aria-live', urgent ? 'assertive' : 'polite');
    el.setAttribute('data-announcement-level', urgent ? 'urgent' : 'normal');

    if (iconEl) {
      iconEl.innerHTML = urgent
        ? '<svg class="w-[18px] h-[18px] sm:w-5 sm:h-5 text-rose-600 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"></path></svg>'
        : '<svg class="w-[18px] h-[18px] sm:w-5 sm:h-5 text-amber-700 shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>';
    }

    textEl.className = urgent
      ? 'text-xs sm:text-sm font-bold text-rose-950 leading-relaxed whitespace-pre-line break-words min-w-0 flex-1'
      : 'text-xs sm:text-sm font-medium text-[#5c3d1e] leading-relaxed whitespace-pre-line break-words min-w-0 flex-1';
    textEl.textContent = text;
  }

  global.escapeHtml = escapeHtml;
  global.formatVenuePlaceHtml = formatVenuePlaceHtml;
  global.normalizeAnnouncementText = normalizeAnnouncementText;
  global.isUrgentAnnouncement = isUrgentAnnouncement;
  global.resolvePreviewAnnouncement = resolvePreviewAnnouncement;
  global.renderAnnouncementBanner = renderAnnouncementBanner;
})(window);
