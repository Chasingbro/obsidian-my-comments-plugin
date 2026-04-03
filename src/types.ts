export type AuthorType = 'self' | 'other';
export type CommentStatus = 'active' | 'edited' | 'deleted';
export type SortMode = 'created_asc' | 'created_desc';

export type PresetTag = '计划' | '建议' | '来源' | '情绪';
export type ReplyFilter = 'all' | 'top';
export type CleanupStrategy = 'system-trash' | 'obsidian-trash';
export type ContentSecurity = 'safe' | 'full';

export interface CommentItem {
  id: number;
  author_type: AuthorType;
  author_name: string;
  created: string;
  updated: string;
  status: CommentStatus;
  tags: string[];
  content: string;
  reply_to: number | null;
}

export interface CommentFileFrontmatter {
  comment_for: string;
}

export interface CommentFileDoc {
  frontmatter: CommentFileFrontmatter;
  comments: CommentItem[];
}

export interface PersonOption {
  name: string;
  emoji?: string;
}

export interface MyCommentsSettings {
  commentsFolder: string;
  selfDisplayName: string;
  selfEmoji: string;
  others: PersonOption[];
  defaultSort: SortMode;
  allowEditOthers: boolean;
  allowDeleteOthers: boolean;
  debugMode: boolean;
  panelState: {
    sortMode: SortMode;
    authorFilter: 'all' | 'self' | 'other';
    tagFilter: string;
    replyFilter: ReplyFilter;
  };
  orphanCleanupStrategy: CleanupStrategy;
  contentSecurity: ContentSecurity;
}
