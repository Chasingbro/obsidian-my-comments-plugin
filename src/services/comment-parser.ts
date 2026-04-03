import matter from 'gray-matter';
import yaml from 'js-yaml';
import type { CommentFileDoc, CommentItem } from '../types';
import { sanitizeComment } from './comment-validator';

export function parseCommentDoc(raw: string): { doc: CommentFileDoc; parseError?: string } {
  const parsed = matter(raw || '');
  const commentFor = typeof parsed.data.comment_for === 'string' ? parsed.data.comment_for : '';

  let comments: CommentItem[] = [];
  let parseError: string | undefined;

  if (parsed.content.trim()) {
    try {
      const loaded = yaml.load(parsed.content);
      if (Array.isArray(loaded)) {
        comments = loaded.map((item) => sanitizeComment(item as Partial<CommentItem>));
      }
    } catch (error) {
      parseError = String(error);
    }
  }

  return {
    doc: {
      frontmatter: { comment_for: commentFor },
      comments,
    },
    parseError,
  };
}

export function serializeCommentDoc(doc: CommentFileDoc): string {
  const front = `---\ncomment_for: ${JSON.stringify(doc.frontmatter.comment_for)}\n---\n\n`;
  const body = doc.comments.length > 0 ? yaml.dump(doc.comments, { lineWidth: 0 }) : '[]\n';
  return `${front}${body}`;
}
