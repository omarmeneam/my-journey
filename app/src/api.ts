import { invoke } from "@tauri-apps/api/core";
import type { Campaign, CampaignSummary } from "./engine/campaign";
import type { Overview } from "./engine/progression";
import type { ActiveTimer, DayTotals, Note, PlanItem, Session } from "./engine/study";
import type { BuildResult, CheckOutcome, Environment, FileEntry, Hints, Opened, RunOutcome, TaskState, TaskView } from "./studio/model";

export interface Profile {
  createdAt: string;
  firstRunDone: boolean;
  globalRank: number;
  globalXp: number;
  bookXp: number;
  currency: number;
}

export interface ShortcutStatus { desktop: string | null; exists: boolean; pointsHere: boolean; target: string | null }
export interface SaveSummary { createdAt: string; globalXp: number; bookXp: number; currency: number; tasksCompleted: number; campaigns: number; workspaceFiles: number; workspaceBytes: number }
export interface SavePreview { save: SaveSummary; current: SaveSummary; archiveSha256: string; archiveBytes: number }

export interface BookInfo {
  id: string; title: string; sizeBytes: number; pageCount: number | null; available: boolean; fileName: string;
}
export interface ReaderState { pdfPage: number; zoom: number; fit: "width" | "page" | "custom" }
export interface Bookmark { pdfPage: number; label: string }
export interface PageNote { pdfPage: number; note: string }

export type Settings = Record<string, string>;

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export const api = {
  getProfile: () => invoke<Profile>("get_profile"),
  getSettings: () => invoke<Settings>("get_settings"),
  setSetting: (key: string, value: string) => invoke<void>("set_setting", { key, value }),
  completeFirstRun: () => invoke<void>("complete_first_run"),
  setFullscreen: (on: boolean) => invoke<void>("set_fullscreen", { on }),
  isFullscreen: () => invoke<boolean>("is_fullscreen"),
  quit: () => invoke<void>("quit_app"),
  // campaigns (validation errors come back as string[])
  validateCampaign: (json: string) => invoke<CampaignSummary>("validate_campaign", { json }),
  importCampaign: (json: string) => invoke<CampaignSummary>("import_campaign", { json }),
  importCampaignFile: () => invoke<CampaignSummary | null>("import_campaign_file"),
  exportCampaignFile: (id: string) => invoke<boolean>("export_campaign_file", { id }),
  campaignJson: (id: string) => invoke<string>("campaign_json", { id }),
  listCampaigns: () => invoke<CampaignSummary[]>("list_campaigns"),
  getCampaign: (id: string, version?: number) => invoke<Campaign | null>("get_campaign", { id, version: version ?? null }),
  appMode: () => invoke<{ sandbox: boolean; prototype: boolean; prototypeBook: string | null }>("app_mode"),
  shortcutStatus: () => invoke<ShortcutStatus>("shortcut_status"),
  shortcutRepair: () => invoke<ShortcutStatus>("shortcut_repair"),
  // saves (file dialogs and archive handling are Rust-side; only a checksum comes back)
  saveExport: () => invoke<SaveSummary | null>("save_export_file"),
  savePickImport: () => invoke<SavePreview | null>("save_pick_import"),
  saveApplyImport: (archiveSha256: string) => invoke<string>("save_apply_import", { archiveSha256 }),
  saveCancelImport: () => invoke<void>("save_cancel_import"),
  // derived progression, lessons (opened only by id, in the real default browser)
  progressOverview: () => invoke<Overview>("progress_overview"),
  lessonSetWatched: (campaignId: string, lessonId: string, watched: boolean) => invoke<void>("lesson_set_watched", { campaignId, lessonId, watched }),
  readingSetDone: (campaignId: string, chapterId: string, done: boolean) => invoke<void>("reading_set_done", { campaignId, chapterId, done }),
  lessonOpen: (campaignId: string, lessonId: string) => invoke<void>("lesson_open", { campaignId, lessonId }),
  videoOpen: (campaignId: string, lessonId: string) => invoke<string>("video_open", { campaignId, lessonId }),
  storyCards: () => invoke<StoryCard[]>("story_cards"),
  storyCardSave: (id: number | null, card: StoryInput) => invoke<number>("story_card_save", { id, card }),
  storyCardDelete: (id: number) => invoke<void>("story_card_delete", { id }),
  storyImportPick: () => invoke<StoryPreview | null>("story_import_pick"),
  storyImportCommit: (cards: StoryInput[]) => invoke<{ added: number; skipped: number }>("story_import_commit", { cards }),
  shopState: () => invoke<ShopState>("shop_state"),
  shopBuy: (itemId: string) => invoke<ShopState>("shop_buy", { itemId }),
  shopEquip: (slot: string, itemId: string | null) => invoke<ShopState>("shop_equip", { slot, itemId }),
  researchOpen: (url: string) => invoke<string>("research_open", { url }),
  // books and reader
  getBook: (id: string) => invoke<BookInfo | null>("get_book", { id }),
  pickBook: (id: string, title: string) => invoke<BookInfo | null>("pick_book", { id, title }),
  debugRegisterBook: (id: string, title: string, path: string) => invoke<BookInfo>("debug_register_book", { id, title, path }),
  setBookPages: (id: string, pages: number) => invoke<void>("set_book_pages", { id, pages }),
  getReaderState: (id: string) => invoke<ReaderState>("get_reader_state", { id }),
  saveReaderState: (id: string, page: number, zoom: number, fit: string) => invoke<void>("save_reader_state", { id, page, zoom, fit }),
  lastRead: () => invoke<{ bookId: string; pdfPage: number } | null>("last_read"),
  listBookmarks: (id: string) => invoke<Bookmark[]>("list_bookmarks", { id }),
  toggleBookmark: (id: string, page: number, label: string) => invoke<boolean>("toggle_bookmark", { id, page, label }),
  listNotes: (id: string) => invoke<PageNote[]>("list_notes", { id }),
  saveNote: (id: string, page: number, note: string) => invoke<void>("save_note", { id, page, note }),
  // Code Studio (student code runs only from studioRun / studioCheck, which the UI calls on an explicit click)
  studioOpenTask: (campaignId: string, taskId: string) => invoke<Opened>("studio_open_task", { campaignId, taskId }),
  studioTaskViews: (campaignId: string) => invoke<TaskView[]>("studio_task_views", { campaignId }),
  taskStates: (campaignId: string) => invoke<TaskState[]>("task_states", { campaignId }),
  studioListFiles: (campaignId: string, taskId: string) => invoke<FileEntry[]>("studio_list_files", { campaignId, taskId }),
  studioReadFile: (campaignId: string, taskId: string, path: string) => invoke<string>("studio_read_file", { campaignId, taskId, path }),
  studioWriteFile: (campaignId: string, taskId: string, path: string, text: string) => invoke<void>("studio_write_file", { campaignId, taskId, path, text }),
  studioCancel: () => invoke<void>("studio_cancel"),
  studioBuild: (campaignId: string, taskId: string) => invoke<BuildResult>("studio_build", { campaignId, taskId }),
  studioRun: (campaignId: string, taskId: string, stdin: string, console = false) => invoke<RunOutcome>("studio_run", { campaignId, taskId, stdin, console }),
  studioCheck: (campaignId: string, taskId: string) => invoke<CheckOutcome>("studio_check", { campaignId, taskId }),
  knowledgeQuestions: (campaignId: string, taskId: string) => invoke<KnowledgeQuestion[]>("knowledge_questions", { campaignId, taskId }),
  knowledgeCheck: (campaignId: string, taskId: string, answers: Record<string, boolean | number | string>) => invoke<CheckOutcome>("knowledge_check", { campaignId, taskId, answers }),
  taskSelfAssess: (campaignId: string, taskId: string, confirmed: boolean) => invoke<CheckOutcome>("task_self_assess", { campaignId, taskId, confirmed }),
  taskHint: (campaignId: string, taskId: string) => invoke<Hints>("task_hint", { campaignId, taskId }),
  taskReference: (campaignId: string, taskId: string, confirmed: boolean) => invoke<string>("task_reference", { campaignId, taskId, confirmed }),
  taskGoAssisted: (campaignId: string, taskId: string) => invoke<TaskState>("task_go_assisted", { campaignId, taskId }),
  studioEnvironment: () => invoke<Environment>("studio_environment"),
  studioOpenInEditor: (campaignId: string, taskId: string) => invoke<string>("studio_open_in_editor", { campaignId, taskId }),
  // trusted terminal (opened only by an explicit click; output arrives as "terminal-data" events)
  terminalOpen: (session: string, campaignId: string | null, taskId: string | null, rows: number, cols: number) => invoke<string>("terminal_open", { session, campaignId, taskId, rows, cols }),
  terminalWrite: (data: string) => invoke<void>("terminal_write", { data }),
  terminalResize: (rows: number, cols: number) => invoke<void>("terminal_resize", { rows, cols }),
  terminalClose: () => invoke<void>("terminal_close"),
  // study tools: timer, sessions, notes, calendar plan, reports (all local; nothing here earns XP)
  studyTimerStatus: () => invoke<ActiveTimer | null>("study_timer_status"),
  studyTimerStart: (label: string, campaignId: string | null, taskId: string | null) => invoke<ActiveTimer>("study_timer_start", { label, campaignId, taskId }),
  studyTimerPause: (paused: boolean) => invoke<ActiveTimer | null>("study_timer_pause", { paused }),
  studyTimerStop: () => invoke<Session | null>("study_timer_stop"),
  studySessions: (days: number) => invoke<Session[]>("study_sessions", { days }),
  studyAddManual: (day: string, minutes: number, label: string, campaignId: string | null, taskId: string | null) => invoke<number>("study_add_manual", { day, minutes, label, campaignId, taskId }),
  studyEditSession: (id: number, minutes: number, label: string) => invoke<void>("study_edit_session", { id, minutes, label }),
  studyDeleteSession: (id: number) => invoke<void>("study_delete_session", { id }),
  studyDailyTotals: (days: number) => invoke<DayTotals[]>("study_daily_totals", { days }),
  studyNotes: (campaignId: string | null, chapterId: string | null, search: string) => invoke<Note[]>("study_notes", { campaignId, chapterId, search }),
  studyNoteSave: (id: number | null, campaignId: string, chapterId: string | null, kind: "note" | "snippet", title: string, body: string) => invoke<number>("study_note_save", { id, campaignId, chapterId, kind, title, body }),
  studyNoteDelete: (id: number) => invoke<void>("study_note_delete", { id }),
  studyPlan: (from: string, to: string) => invoke<PlanItem[]>("study_plan", { from, to }),
  studyPlanMissed: (today: string) => invoke<PlanItem[]>("study_plan_missed", { today }),
  studyPlanAdd: (day: string, title: string, minutes: number, campaignId: string | null, taskId: string | null) => invoke<number>("study_plan_add", { day, title, minutes, campaignId, taskId }),
  studyPlanStatus: (id: number, status: "planned" | "done" | "dropped") => invoke<void>("study_plan_status", { id, status }),
  studyPlanMove: (id: number, day: string) => invoke<void>("study_plan_move", { id, day }),
  studyPlanDelete: (id: number) => invoke<void>("study_plan_delete", { id }),
  mentorQuiz: (campaignId: string, count: number, seed: number) => invoke<QuizQuestion[]>("mentor_quiz", { campaignId, count, seed }),
  mentorQuizGrade: (campaignId: string, answers: Record<string, boolean | number | string>) => invoke<Record<string, boolean>>("mentor_quiz_grade", { campaignId, answers }),
  exportPngFile: (name: string, bytes: number[]) => invoke<boolean>("export_png_file", { name, bytes }),
  exportReportFile: (name: string, ext: "md" | "csv" | "txt" | "json", contents: string) => invoke<boolean>("export_report_file", { name, ext, contents }),
  // local git for task workspaces (no remote, no push)
  gitStatus: (campaignId: string, taskId: string) => invoke<GitStatus>("git_status", { campaignId, taskId }),
  gitInit: (campaignId: string, taskId: string) => invoke<void>("git_init", { campaignId, taskId }),
  gitDiff: (campaignId: string, taskId: string, path: string | null) => invoke<string>("git_diff", { campaignId, taskId, path }),
  gitCommit: (campaignId: string, taskId: string, message: string, confirmed: boolean) => invoke<string>("git_commit", { campaignId, taskId, message, confirmed }),
};

export interface GitChange { kind: "modified" | "added" | "deleted" | "renamed" | "untracked"; path: string }
export interface GitStatus { available: boolean; initialized: boolean; branch: string | null; hasCommits: boolean; changes: GitChange[] }
export type StoryKind = "work" | "education" | "project" | "certificate" | "skill" | "note";
export interface StoryInput { kind: StoryKind; title: string; org: string; starts: string; ends: string; body: string; url: string }
export interface StoryCard extends StoryInput { id: number; source: "manual" | "linkedin-export"; updatedAt: string }
export interface StoryPreview { cards: StoryInput[]; read: string[]; missing: string[]; unopened: number; truncated: number }

export interface ShopItem { id: string; slot: string; name: string; desc: string; price: number; owned: boolean; equipped: boolean }
export interface ShopState { balance: number; items: ShopItem[]; purchasesOpen: boolean }

export interface QuizQuestion extends KnowledgeQuestion { key: string; source: string }
export interface KnowledgeQuestion { id: string; type: "true-false" | "short" | "choice"; prompt: string; options?: string[] }

export const bookUrl = (id: string) => `http://book.localhost/${encodeURIComponent(id)}`;

export const errText = (e: unknown): string => (Array.isArray(e) ? e.join("\n") : e instanceof Error ? e.message : String(e));

export interface UiSettings {
  masterVolume: number;
  musicVolume: number;
  ambienceVolume: number;
  effectsVolume: number;
  roomTrack: string;
  focusTrack: string;
  ambienceTrack: string;
  muted: boolean;
  quietMode: boolean;
  reducedMotion: boolean;
  rain: boolean;
  highContrast: boolean;
  scale: number;
  fullscreen: boolean;
  /** Recovery: show the v0.1 room instead of the studio (takes effect at the next start). */
  legacyRoom: boolean;
}

export function parseSettings(s: Settings): UiSettings {
  const b = (k: string, d: boolean) => (s[k] === undefined ? d : s[k] === "true");
  const n = (k: string, d: number) => (s[k] === undefined ? d : Number(s[k]));
  return {
    masterVolume: n("audio.master", 0.6),
    musicVolume: n("audio.music", 0.6),
    ambienceVolume: n("audio.ambience", 0.6),
    effectsVolume: n("audio.effects", 0.8),
    roomTrack: s["audio.roomTrack"] ?? "auto",
    focusTrack: s["audio.focusTrack"] ?? "auto",
    ambienceTrack: s["audio.ambienceTrack"] ?? "synth",
    muted: b("audio.muted", false),
    quietMode: b("ui.quietMode", false),
    reducedMotion: b("ui.reducedMotion", window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false),
    rain: b("ui.rain", true),
    highContrast: b("ui.highContrast", false),
    scale: n("ui.scale", 1),
    fullscreen: b("display.fullscreen", true),
    legacyRoom: b("ui.legacyRoom", false),
  };
}
