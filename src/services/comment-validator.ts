import { COMMENT_PLACEHOLDER_FOR_DELETED, PRESET_TAGS } from '../constants';
import type { CommentItem, CommentStatus } from '../types';

const ALLOWED_STATUS: CommentStatus[] = ['active', 'edited', 'deleted'];

export function sanitizeComment(input: Partial<CommentItem>): CommentItem {
  const now = new Date().toISOString();
  const tags = Array.isArray(input.tags)
    ? input.tags.filter((tag): tag is string => typeof tag === 'string')
    : [];

  const status = ALLOWED_STATUS.includes(input.status as CommentStatus)
    ? (input.status as CommentStatus)
    : 'active';

  const safe: CommentItem = {
    id: typeof input.id === 'number' ? input.id : Date.now(),
    author_type: input.author_type === 'other' ? 'other' : 'self',
    author_name: typeof input.author_name === 'string' && input.author_name.trim() ? input.author_name : '自己',
    created: typeof input.created === 'string' ? input.created : now,
    updated: typeof input.updated === 'string' ? input.updated : now,
    status,
    tags,
    content: typeof input.content === 'string' ? input.content : '',
    reply_to: typeof input.reply_to === 'number' ? input.reply_to : null,
  };

  if (safe.status === 'deleted' && !safe.content.trim()) {
    safe.content = COMMENT_PLACEHOLDER_FOR_DELETED;
  }

  return safe;
}

export function validateTags(tags: string[]): string[] {
  return tags.filter((tag) => PRESET_TAGS.includes(tag as (typeof PRESET_TAGS)[number]));
}
