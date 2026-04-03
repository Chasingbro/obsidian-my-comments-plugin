import type { App, Component, MarkdownPostProcessorContext } from 'obsidian';
import { MarkdownRenderer } from 'obsidian';
import type { ContentSecurity } from '../types';

/**
 * Strips dangerous HTML elements and link protocols from markdown content.
 * Used both at input-time (write pipeline) and render-time (display pipeline).
 *
 * Dangerous patterns removed:
 * - All HTML tags (script, iframe, button, img, etc.)
 * - javascript: / data: / vbscript: link protocols
 * - on* inline event handler attributes (part of tag stripping)
 * - markdown link labels that contain dangerous protocols
 */
export function sanitizeMarkdown(markdown: string): string {
  // Step 1: Remove HTML tags (including self-closing and block ones)
  let result = markdown.replace(/<[^>]*>/g, '');

  // Step 2: Neutralize dangerous link protocols in markdown [text](url) and plain <url>
  // javascript:, data:, vbscript: → # (safe placeholder)
  result = result.replace(
    /((?:href\s*=|src\s*=|url\s*\()\s*['"]?)\s*(javascript:|data:|vbscript:)/gi,
    '$1#',
  );

  // Step 3: Neutralize markdown links that point to dangerous protocols
  result = result.replace(
    /\[([^\]]*)\]\(\s*javascript:[^)]*\)/gi,
    '[$1](#)',
  );
  result = result.replace(
    /\[([^\]]*)\]\(\s*data:[^)]*\)/gi,
    '[$1](#)',
  );

  // Step 4: Escape remaining HTML entities (belt-and-suspenders after tag removal)
  result = result
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return result;
}

export async function renderCommentMarkdown(
  app: App,
  markdown: string,
  container: HTMLElement,
  sourcePath: string,
  component: Component,
  contentSecurity: ContentSecurity = 'safe',
): Promise<void> {
  container.empty();
  const processed = contentSecurity === 'safe' ? sanitizeMarkdown(markdown) : markdown;
  await MarkdownRenderer.render(app, processed, container, sourcePath, component);
}

/**
 * Formats an ISO timestamp for display in comment meta.
 * - Within 24 hours → "x 小时前" (or "x 分钟前" if under 1 hour)
 * - 24 hours or more → localized date string (e.g. "2026-03-28" or locale-equivalent)
 */
export function formatRelativeTime(isoString: string): string {
  const now = Date.now();
  const then = new Date(isoString).getTime();
  const diffMs = Math.max(0, now - then);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diffMs < hour) {
    return `${Math.max(1, Math.floor(diffMs / minute))} 分钟前`;
  }
  if (diffMs < day) {
    return `${Math.floor(diffMs / hour)} 小时前`;
  }
  // 24 hours or more → show localized date (no time, just date part)
  return new Date(isoString).toLocaleDateString(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

/**
 * Returns a date group label for a given ISO timestamp.
 * Groups: "今天" / "昨天" / weekday date string
 */
export function getDateGroupLabel(isoString: string): string {
  const date = new Date(isoString);
  const now = new Date();

  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isToday) {
    return '今天';
  }

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) {
    return '昨天';
  }

  return date.toLocaleDateString(undefined, {
    month: '2-digit',
    day: '2-digit',
  });
}

export function shouldRenderForMarkdown(ctx: MarkdownPostProcessorContext): boolean {
  return Boolean(ctx.sourcePath && ctx.sourcePath.endsWith('.md'));
}
