export interface User {
  id: string;
  username: string;
  display_name: string;
  role: 'super_admin' | 'member';
  avatar_color: string;
  must_change_password: number;
  is_suspended?: number;
  created_at?: string;
  workspaceIds?: string[];
}

export interface Workspace {
  id: string;
  name: string;
  slug: string;
  description: string;
  is_protected: number;
  allow_dm: number;
  allow_external_links: number;
  word_filter_enabled: number;
  quiet_hours_enabled: number;
  quiet_hours_start: string;
  quiet_hours_end: string;
  member_role?: string;
  channels?: Channel[];
}

export interface Channel {
  id: string;
  workspace_id: string;
  name: string;
  description: string;
  type: 'public' | 'private' | 'dm';
  is_locked?: number;
  dm_partner?: {
    id: string;
    username: string;
    display_name: string;
    avatar_color: string;
  } | null;
}

export interface WorkspaceMember {
  id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  workspace_role: string;
}

export interface ReactionGroup {
  emoji: string;
  userIds: string[];
}

export interface Message {
  id: string;
  channel_id: string;
  user_id: string;
  username: string;
  display_name: string;
  avatar_color: string;
  content: string;
  reply_to_id: string | null;
  reply_content: string | null;
  reply_author: string | null;
  attachment_url: string | null;
  attachment_type: 'image' | 'audio' | 'file' | null;
  attachment_name: string | null;
  is_edited: number;
  is_deleted: number;
  is_pinned: number;
  created_at: string;
  reactions: ReactionGroup[];
}

export interface Report {
  id: string;
  message_id: string;
  workspace_id: string;
  workspace_name: string;
  reported_by: string;
  reporter_name: string;
  author_id: string;
  author_username: string;
  author_display_name: string;
  message_content: string;
  is_deleted: number;
  reason: string;
  status: 'pending' | 'resolved' | 'dismissed';
  created_at: string;
}

export interface BannedWord {
  id: string;
  workspace_id: string | null;
  word: string;
  created_at: string;
}
