'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Globe,
  Loader2,
  Plus,
  SidebarClose,
  SidebarOpen,
  Eye,
  Circle,
  Save,
  WifiOff,
  X,
  Link2,
  Settings,
  ChevronDown,
  Box,
  Sparkles,
  FolderOpen,
  ArrowUpRight,
  AlertTriangle,
} from 'lucide-react';
import type { ProjectSiteTopNavItem } from '@anydocs/core';
import { renderPageContent } from '@anydocs/core/render-page-content';

import type { ApiSourceDoc, DocsLang, NavItem, NavigationDoc, PageDoc, PageStatus } from '@/lib/docs/types';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { LocalStudioSettings } from '@/components/studio/local-studio-settings';
import { NavigationItemDialog, type NavigationItemDialogValues } from '@/components/studio/navigation-item-dialog';
import dynamic from 'next/dynamic';
import { NavigationComposer } from '@/components/studio/navigation-composer';
import { VaultSidebar } from '@/components/studio/vault-sidebar';
import { LibrarySurface } from '@/components/studio/library-surface';
import { OnboardingStepper } from '@/components/studio/onboarding-stepper';
import { SettingsScreen } from '@/components/studio/settings-screen';
import {
  RuntimeModeIndicator,
  bootModeToRuntimeMode,
} from '@/components/studio/runtime-mode-indicator';
import { reportColdStartReached } from '@/lib/runtime/cold-start';
import { CommandPalette } from '@/components/studio/command-palette';
import { AuditLogView } from '@/components/studio/audit-log-view';
import { BuildPublishView } from '@/components/studio/build-publish-view';
import { createLocalApiUrl } from '@/components/studio/local-api-url';
import './studio-theme.css';

// Code-split the Plate-backed `<EditorHost>` so its ~40-package transitive
// dependency chain (from `@anydocs/editor`) lives in its own chunk and
// never enters the docs-export bundle (Studio routes are pruned at export
// time). `ssr: false` matches the rest of Studio which is dev-only client
// rendering. Story 7.3 retired the legacy `<YooptaDocEditor>` arm — the
// new Plate-backed editor is now the sole Studio editor surface.
const EditorHost = dynamic(
  () => import('@/lib/editor-host').then((mod) => mod.EditorHost),
  { ssr: false },
);
import { formatLanguageLabel } from '@/components/studio/language-label';
import {
  type StudioProject,
  hasNativeDirectoryPicker,
  loadProjectsFromStorage,
  normalizeAbsoluteProjectPath,
  pickNativeProjectPath,
  removeRecentProject,
  registerRecentProject,
  saveProjectsToStorage,
} from '@/components/studio/project-registry';
import {
  hasNativeDesktopPathOpener,
  onNativeDesktopMenuAction,
  type DesktopMenuAction,
} from '@/components/studio/native-desktop-bridge';
import {
  createLockedStudioProject,
  type StudioBootContext,
} from '@/components/studio/studio-boot';
import { WelcomeScreen } from '@/components/studio/welcome-screen';
import {
  type DeletePageResponse,
  type StudioBuildResponse,
  type StudioHost,
  type StudioPreviewResponse,
  type StudioProjectResponse,
  type StudioProjectSettingsPatch,
} from '@/components/studio/backend';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { listResolvedProjectPageTemplates } from '@/lib/page-templates';
import { docsThemeRegistry } from '@/lib/themes/registry';
import {
  filterNavigationToGroup,
  findFirstPageIdInGroup,
  pageBelongsToGroup,
  resolveTopNavLabel,
} from '@/lib/themes/atlas-nav';
import { isTopNavDestination, isVisibleTopNavItem } from '@anydocs/core/reader';
import { cn } from '@/lib/utils';
import { MacWindow } from '@/lib/desktop-shell';
import {
  type LoadState,
  type ProjectState,
  type RightSidebarMode,
  type WorkflowAction,
  type WorkflowDiagnostic,
  type WorkflowResultHistoryEntry,
  type WorkflowSuccess,
  type SidebarCreateDialog,
  STUDIO_BOOTSTRAP_RETRY_DELAYS_MS,
  applyPagePatch,
  applyProjectPatch,
  formatWorkflowActionLabel,
  formatWorkflowResultSummary,
  formatWorkflowResolvedAt,
  isTransientStudioBootstrapError,
  removePageRefsFromNav,
  replaceNavigationGroupChildren,
  sanitizeApiSourcesForSave,
  shouldInvalidateReviewApproval,
  slugifyGroupId,
  sortPagesBySlug,
  upsertPageInList,
  validateStudioNavAndPages,
} from '@/components/studio/local-studio-utils';
import { useWorkflowState } from '@/components/studio/use-workflow-state';

type LocalStudioAppProps = {
  bootContext: StudioBootContext;
  host: StudioHost;
};

/**
 * Turn whatever `reload()` throws into a human-readable message. Errors that
 * cross a native/IPC or HTTP boundary can arrive as plain objects/strings (not
 * JS `Error`s), so a bare `instanceof Error` check would discard the real cause
 * and fall back to a useless generic string. Preserve the detail where possible.
 */
function describeLoadError(error: unknown): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  if (error && typeof error === 'object') {
    const record = error as { message?: unknown; kind?: unknown };
    if (typeof record.message === 'string' && record.message.trim()) {
      return record.message;
    }
    if (typeof record.kind === 'string' && record.kind.trim()) {
      return record.kind;
    }
  }
  return 'Failed to load project';
}

function createCopySlug(baseSlug: string, pages: PageDoc[]) {
  const normalizedBase = `${baseSlug.replace(/\/+$/g, '') || 'page'}-copy`;
  const used = new Set(pages.map((page) => page.slug));
  const usedIds = new Set(pages.map((page) => page.id));

  if (!used.has(normalizedBase) && !usedIds.has(derivePageIdFromSlug(normalizedBase))) {
    return normalizedBase;
  }

  for (let index = 2; index < 1000; index += 1) {
    const candidate = `${normalizedBase}-${index}`;
    if (!used.has(candidate) && !usedIds.has(derivePageIdFromSlug(candidate))) {
      return candidate;
    }
  }

  return `${normalizedBase}-${Date.now().toString(36)}`;
}

function derivePageIdFromSlug(slug: string) {
  const leaf = slug.split('/').filter(Boolean).at(-1) ?? slug;
  const safe = leaf
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  return safe || `page-${Date.now().toString(36)}`;
}

function insertPageAfterSource(items: NavItem[], sourcePageId: string, newPageId: string): { items: NavItem[]; inserted: boolean } {
  let inserted = false;
  const nextItems: NavItem[] = [];

  for (const item of items) {
    if (item.type === 'section' || item.type === 'folder') {
      const nested = insertPageAfterSource(item.children, sourcePageId, newPageId);
      inserted = inserted || nested.inserted;
      nextItems.push({ ...item, children: nested.items });
      continue;
    }

    nextItems.push(item);
    if (!inserted && item.type === 'page' && item.pageId === sourcePageId) {
      nextItems.push({ type: 'page', pageId: newPageId });
      inserted = true;
    }
  }

  return { items: nextItems, inserted };
}

export function LocalStudioApp({ bootContext, host }: LocalStudioAppProps) {
  const studioHost = host;
  const lockedProject = useMemo(() => createLockedStudioProject(bootContext), [bootContext]);
  const isProjectLocked = bootContext.mode === 'cli';
  const isDesktopRuntime = bootContext.mode === 'desktop';
  // Story 13.2 four-region shell: LocalAgentPanel (right) visibility. The left
  // VaultSidebar toggles via the pre-existing `leftSidebarOpen` (single source of
  // truth — the header button, ⌘\, and the MacWindow titlebar all drive it).
  const [agentPanelVisible, setAgentPanelVisible] = useState(false);
  // Story 13.3: left-rail view — 'navigation' (structural NavigationComposer, default,
  // keeps Phase 1 acceptance flows intact) vs 'files' (VaultSidebar file-tree).
  const [leftRailView, setLeftRailView] = useState<'navigation' | 'files'>('navigation');
  // Story 13.6: the six-sub-page Settings screen (additive overlay; the existing
  // right-aside project/page settings panel is left untouched for Phase 1 flows).
  const [settingsScreenOpen, setSettingsScreenOpen] = useState(false);
  // Story 13.7: ⌘P / ⌘O command palette overlay.
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Story 13.10: Audit Log Query view overlay.
  const [auditViewOpen, setAuditViewOpen] = useState(false);
  // Story 13.9: full-window Build & Publish view overlay.
  const [buildViewOpen, setBuildViewOpen] = useState(false);
  // Story 13.5: first-launch onboarding completion (persisted). Lazy-init from localStorage
  // so it never shows for returning users; never shows in cli/locked boot (projectId is set).
  const [onboardingComplete, setOnboardingComplete] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem('anydocs.onboarding.completed') === '1';
    } catch {
      return true;
    }
  });
  const [projectId, setProjectId] = useState<string>(lockedProject?.id ?? '');
  const [lang, setLang] = useState<DocsLang | null>(null);
  const [load, setLoad] = useState<LoadState>({ nav: null, pages: [], loading: true, error: null });
  const [navDraft, setNavDraft] = useState<NavigationDoc | null>(null);
  const [navDirty, setNavDirty] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [active, setActive] = useState<PageDoc | null>(null);
  const [activeLoading, setActiveLoading] = useState(false);

  // Story 9.7 (NFR26): the first time an editor is mounted for a page, signal
  // process-start → editable to the desktop shell. One-shot; no-op on web.
  useEffect(() => {
    if (active?.id) reportColdStartReached();
  }, [active?.id]);
  const [dirty, setDirty] = useState(false);
  const [dirtyTick, setDirtyTick] = useState(0);
  const [saving, setSaving] = useState(false);
  const [savingNav, setSavingNav] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [navSaveError, setNavSaveError] = useState<string | null>(null);
  const [filter] = useState('');
  const [projectState, setProjectState] = useState<ProjectState>(null);
  const [projectDirty, setProjectDirty] = useState(false);
  const [projectDirtyTick, setProjectDirtyTick] = useState(0);
  const [projectSaving, setProjectSaving] = useState(false);
  const [projectSaveError, setProjectSaveError] = useState<string | null>(null);
  const {
    workflowBusy,
    setWorkflowBusy,
    workflowMessage,
    setWorkflowMessage,
    workflowError,
    setWorkflowError,
    workflowSuccess,
    setWorkflowSuccess,
    workflowResultAction,
    setWorkflowResultAction,
    workflowStartedAt,
    setWorkflowStartedAt,
    workflowAction,
    setWorkflowAction,
    workflowMenuOpen,
    setWorkflowMenuOpen,
    workflowHistory,
    workflowMenuRef,
    workflowBusyLabel,
    workflowElapsedLabel,
    workflowStageHint,
    showWorkflowStageHint,
    workflowResolvedLabel,
    workflowErrorDiagnostic,
    workflowHistoryEntries,
    clearWorkflowResult,
    persistWorkflowResult,
    handleOpenWorkflowArtifactRoot,
  } = useWorkflowState(projectId);

  const [navDirtyTick, setNavDirtyTick] = useState(0);
  const [selectedTopNavGroupId, setSelectedTopNavGroupId] = useState<string | null>(null);
  const [leftSidebarOpen, setLeftSidebarOpen] = useState(true);
  const [rightSidebarMode, setRightSidebarMode] = useState<RightSidebarMode>(null);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [workspaceToolsOpen, setWorkspaceToolsOpen] = useState(false);
  const [sidebarCreateDialog, setSidebarCreateDialog] = useState<SidebarCreateDialog>(null);
  const [isOpeningFolder, setIsOpeningFolder] = useState(false);
  const [recentProjects, setRecentProjects] = useState<StudioProject[]>(lockedProject ? [lockedProject] : []);
  
  // Load recent projects and check URL params on mount
  useEffect(() => {
    if (lockedProject) {
      setRecentProjects([lockedProject]);
      setProjectId(lockedProject.id);
      return;
    }

    const projects = loadProjectsFromStorage();
    setRecentProjects(projects);
    
    // Check URL params for project ID and initial page ID
    const params = new URLSearchParams(window.location.search);
    const projectIdParam = params.get('p');
    if (projectIdParam) {
      const project = projects.find(p => p.id === projectIdParam);
      if (project) {
        setProjectId(project.id);
      }
    }
    const pageIdParam = params.get('page');
    if (pageIdParam) {
      pendingPageIdFromUrlRef.current = pageIdParam;
    }
  }, [lockedProject]);
  
  // Connection status (simulated as always connected for local)
  const isConnected = !load.error && !load.loading;
  const lastSavedTime = saving
    ? 'Saving...'
    : saveError
      ? 'Save failed'
      : dirty
        ? 'Unsaved changes'
        : navDirty
          ? 'Unsaved navigation changes'
          : 'All changes saved';
  const projectSaveStatus = projectSaving ? 'Saving project...' : projectSaveError ? 'Project save failed' : projectDirty ? 'Unsaved project settings' : null;
  const selectedProject = useMemo(
    () => recentProjects.find((project) => project.id === projectId) ?? null,
    [projectId, recentProjects],
  );
  const navDirtyRef = useRef(false);
  navDirtyRef.current = navDirty;
  const scope = useMemo(() => ({ projectId, path: selectedProject?.path, lang }), [projectId, selectedProject?.path, lang]);
  const currentScope = useRef(scope);
  const pendingPageSave = useRef<Promise<PageDoc | null> | null>(null);
  const lastPageAttempt = useRef<number | null>(null);
  const pageListVersion = useRef(0);
  const creatingRef = useRef(false);
  const [creating, setCreating] = useState(false);
  const deletingRef = useRef(false);
  const [deleting, setDeleting] = useState(false);
  const savingNavRef = useRef(false);
  const pendingNavSave = useRef<Promise<NavigationDoc> | null>(null);
  const navDirtyTickRef = useRef(0);
  navDirtyTickRef.current = navDirtyTick;
  const projectDirtyRef = useRef(false);
  projectDirtyRef.current = projectDirty;
  const projectDirtyTickRef = useRef(0);
  projectDirtyTickRef.current = projectDirtyTick;
  const projectSavingRef = useRef(false);
  const savedTopNavRef = useRef<ProjectSiteTopNavItem[]>([]);
  // An in-flight save may finish after a newer edit. Retry only the newer
  // revision, never an unchanged failed request in an autosave loop.
  const lastNavAttempt = useRef<number | null>(null);
  const lastProjectAttempt = useRef<number | null>(null);
  const reloadVersion = useRef(0);
  const removingLanguage = !!(lang && projectState && !projectState.languages.includes(lang));
  const lockDocument = deleting || (projectSaving && removingLanguage);
  const languageChangeBlocked = load.loading || saving || creating || deleting || navDirty || savingNav || projectDirty || projectSaving;
  const canOpenLocalPath = hasNativeDesktopPathOpener();

  const stopPreviewSessions = useCallback(async () => {
    try {
      await studioHost.stopPreview(projectId, selectedProject?.path);
    } catch {
      // Preview cleanup should not block project switching or closing.
    }
  }, [projectId, selectedProject, studioHost]);

  // Dirty/autosave refs are declared up front so flushDirtyActive (and the
  // context-change handlers below) can reach them without depending on
  // declaration order. The `.current = ...` sync assignments still live next
  // to the autosave effect where the source state is set up.
  const dirtyRef = useRef(false);
  const dirtyTickRef = useRef(0);
  const activeRef = useRef<PageDoc | null>(null);
  const onSaveRef = useRef<((next: PageDoc) => Promise<PageDoc | null>) | null>(null);

  // Flush pending edits on the current page before the surrounding context
  // (page, language, project) is torn down. Returns false if the save failed
  // or if the user kept editing during the save (dirtyTick bumped), so callers
  // can bail out of the transition and preserve in-progress work.
  const flushDirtyActive = useCallback(async (): Promise<boolean> => {
    if (pendingPageSave.current && !(await pendingPageSave.current)) return false;
    if (!dirtyRef.current || !activeRef.current) return true;
    const save = onSaveRef.current;
    if (!save) return false;
    const saved = await save(activeRef.current);
    return saved !== null;
  }, []);

  const canLeaveProject = useCallback(async () => {
    if (!(await flushDirtyActive())) return false;
    return !navDirtyRef.current && !savingNavRef.current && !projectDirtyRef.current &&
      !projectSavingRef.current && !deletingRef.current && !creatingRef.current;
  }, [flushDirtyActive]);

  const handleOpenFolder = useCallback(async (projectPathOverride?: string) => {
    if (!bootContext.canOpenExternalProject) {
      return;
    }

    setIsOpeningFolder(true);
    try {
      await stopPreviewSessions();
      const projectPath = projectPathOverride
        ? normalizeAbsoluteProjectPath(projectPathOverride)
        : await pickNativeProjectPath();
      if (!projectPath || !(await canLeaveProject())) {
        return;
      }

      const { current, projects } = registerRecentProject(recentProjects, projectPath);
      if (bootContext.canManageRecentProjects) {
        saveProjectsToStorage(projects);
      }
      setRecentProjects(projects);
      setProjectId(current.id);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') {
        alert(e instanceof Error ? e.message : 'Failed to open folder');
      }
    } finally {
      setIsOpeningFolder(false);
    }
  }, [bootContext.canManageRecentProjects, bootContext.canOpenExternalProject, canLeaveProject, recentProjects, stopPreviewSessions]);

  // Story 13.2: shell keyboard shortcuts — ⌘\ toggles the VaultSidebar, ⌘. toggles
  // the LocalAgentPanel. Requires meta/ctrl so typing "\" or "." in the editor is safe.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!event.metaKey && !event.ctrlKey) return;
      if (event.key === '\\') {
        event.preventDefault();
        setLeftSidebarOpen((open) => !open);
      } else if (event.key === '.') {
        event.preventDefault();
        setAgentPanelVisible((visible) => !visible);
      } else if (event.key === 'p' || event.key === 'o') {
        // ⌘P / ⌘O — command palette (Story 13.7). ⌘O is the "Switch file" entry.
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleCreateProject = useCallback(async (projectPathInput: string) => {
    if (bootContext.mode !== 'desktop') {
      throw new Error('Create Project is available in the desktop Studio runtime.');
    }

    if (!(await canLeaveProject())) return;

    const projectPath = normalizeAbsoluteProjectPath(projectPathInput);
    await stopPreviewSessions();
    if (!(await canLeaveProject())) return;
    const created = await studioHost.createProject({ projectPath, agent: 'codex' });
    if (!(await canLeaveProject())) return;
    const projectRoot = created.project.paths.projectRoot;
    const { current, projects } = registerRecentProject(recentProjects, projectRoot);
    if (bootContext.canManageRecentProjects) {
      saveProjectsToStorage(projects);
    }
    setRecentProjects(projects);
    setProjectId(current.id);
    setLang(created.project.config.defaultLanguage);
    setWorkflowMessage(`Project created at ${projectRoot}`);
  }, [
    bootContext.canManageRecentProjects,
    bootContext.mode,
    canLeaveProject,
    recentProjects,
    setWorkflowMessage,
    stopPreviewSessions,
    studioHost,
  ]);

  const handleProjectSelect = useCallback(async (project: StudioProject) => {
    if (!bootContext.canSwitchProjects) {
      return;
    }

    if (!(await canLeaveProject())) return;
    await stopPreviewSessions();
    if (!(await canLeaveProject())) return;
    const updated = recentProjects.map(p =>
      p.id === project.id
        ? { ...p, lastOpened: Date.now() }
        : p
    ).sort((a, b) => b.lastOpened - a.lastOpened);
    if (bootContext.canManageRecentProjects) {
      saveProjectsToStorage(updated);
    }
    setRecentProjects(updated);
    setProjectId(project.id);
  }, [bootContext.canManageRecentProjects, bootContext.canSwitchProjects, canLeaveProject, recentProjects, stopPreviewSessions]);

  const handleCloseProject = useCallback(async () => {
    if (!(await canLeaveProject())) return;
    await stopPreviewSessions();
    if (!(await canLeaveProject())) return;
    setProjectId('');
  }, [canLeaveProject, stopPreviewSessions]);

  const handleRecentProjectRemove = useCallback((project: StudioProject) => {
    if (!bootContext.canManageRecentProjects) {
      return;
    }

    const nextProjects = removeRecentProject(recentProjects, project.id);
    saveProjectsToStorage(nextProjects);
    setRecentProjects(nextProjects);
  }, [bootContext.canManageRecentProjects, recentProjects]);

  const activeIdRef = useRef<string | null>(null);
  activeIdRef.current = activeId;
  const pendingLanguagePageSlugRef = useRef<string | null>(null);
  const pendingPageIdFromUrlRef = useRef<string | null>(null);

  const reload = useCallback(async () => {
    const request = ++reloadVersion.current;
    const pagesVersion = pageListVersion.current;
    const settingsVersion = projectDirtyTickRef.current;
    const navigationVersion = navDirtyTickRef.current;
    const startedWithDraft = navDirtyRef.current || savingNavRef.current;
    if (!projectId) {
      setLoad({ nav: null, pages: [], loading: false, error: null });
      setNavDraft(null);
      setProjectState(null);
      clearWorkflowResult(undefined, { clearHistory: true });
      setRightSidebarMode(null);
      return;
    }
    if (!selectedProject?.path) {
      setProjectState(null);
      setRightSidebarMode(null);
      setLoad({ nav: null, pages: [], loading: false, error: 'Reopen the project root to continue.' });
      return;
    }
    setLoad((s) => ({ ...s, loading: true, error: null }));
    try {
      let project;
      let pages;
      let nav;
      let apiSources;

      for (let attempt = 0; ; attempt += 1) {
        try {
          project = await studioHost.getProject(projectId, selectedProject.path);
          if (request !== reloadVersion.current) return;
          const nextLang = lang && project.config.languages.includes(lang)
            ? lang
            : project.config.defaultLanguage;
          [nav, pages, apiSources] = await Promise.all([
            studioHost.getNavigation(nextLang, projectId, selectedProject.path),
            studioHost.getPages(nextLang, projectId, selectedProject.path),
            studioHost.getApiSources(projectId, selectedProject.path),
          ]);

          if (request !== reloadVersion.current) return;
          if (lang !== nextLang) {
            setLang(nextLang);
          }

          break;
        } catch (error) {
          if (request !== reloadVersion.current) return;
          if (attempt >= STUDIO_BOOTSTRAP_RETRY_DELAYS_MS.length || !isTransientStudioBootstrapError(error)) {
            throw error;
          }

          await new Promise((resolve) => setTimeout(resolve, STUDIO_BOOTSTRAP_RETRY_DELAYS_MS[attempt]));
        }
      }

      const nextLang = lang && project.config.languages.includes(lang)
        ? lang
        : project.config.defaultLanguage;
      if (projectDirtyTickRef.current === settingsVersion) {
        savedTopNavRef.current = project.config.site.navigation?.topNav ?? [];
        setProjectState({
          name: project.config.name,
          projectRoot: project.paths.projectRoot,
          languages: project.config.languages,
          defaultLanguage: project.config.defaultLanguage,
          themeId: project.config.site.theme.id,
          siteTitle: project.config.site.theme.branding?.siteTitle ?? '',
          homeLabel: project.config.site.theme.branding?.homeLabel ?? '',
          faviconSrc: project.config.site.theme.branding?.faviconSrc ?? '',
          logoSrc: project.config.site.theme.branding?.logoSrc ?? '',
          logoAlt: project.config.site.theme.branding?.logoAlt ?? '',
          showSearch: project.config.site.theme.chrome?.showSearch ?? true,
          primaryColor: project.config.site.theme.colors?.primary ?? '',
          primaryForegroundColor: project.config.site.theme.colors?.primaryForeground ?? '',
          accentColor: project.config.site.theme.colors?.accent ?? '',
          accentForegroundColor: project.config.site.theme.colors?.accentForeground ?? '',
          sidebarActiveColor: project.config.site.theme.colors?.sidebarActive ?? '',
          sidebarActiveForegroundColor: project.config.site.theme.colors?.sidebarActiveForeground ?? '',
          codeTheme: project.config.site.theme.codeTheme ?? 'github-dark',
          topNavItems: project.config.site.navigation?.topNav ?? [],
          authoringTemplates: listResolvedProjectPageTemplates(project.config),
          apiSources: apiSources.sources,
          outputDir: project.config.build?.outputDir ?? '',
          siteUrl: project.config.site?.url ?? '',
          projectId: project.config.projectId,
        });
        setProjectDirty(false);
        setProjectSaveError(null);
      }
      // A navigation PUT may already have completed while this GET was
      // in flight. Its response must not be replaced with an older tree.
      const preserveDraftNavigation = lang === nextLang && (startedWithDraft || navDirtyRef.current ||
        savingNavRef.current || navigationVersion !== navDirtyTickRef.current);
      const preservePages = lang === nextLang && pagesVersion !== pageListVersion.current;
      setLoad(current => ({
        // Keep the last successful snapshot separate from editable drafts.
        nav: preserveDraftNavigation ? current.nav ?? nav : nav,
        pages: preservePages ? current.pages : pages.pages,
        issues: pages.issues,
        loading: false,
        error: null,
      }));
      if (!preserveDraftNavigation) {
        setNavDraft(nav);
        setNavDirty(false);
      }
      const currentActiveId = activeIdRef.current;
      const fallbackPageId =
        pendingLanguagePageSlugRef.current
          ? pages.pages.find((page) => page.slug === pendingLanguagePageSlugRef.current)?.id ?? null
          : pendingPageIdFromUrlRef.current
            ? pages.pages.find((page) => page.id === pendingPageIdFromUrlRef.current)?.id ?? null
            : null;
      pendingLanguagePageSlugRef.current = null;
      pendingPageIdFromUrlRef.current = null;

      // Only reset activeId if it's not valid for the newly loaded language/project.
      if (!preservePages && (!currentActiveId || !pages.pages.find((p) => p.id === currentActiveId))) {
        setActiveId(fallbackPageId ?? pages.pages[0]?.id ?? null);
      }
    } catch (e: unknown) {
      if (request !== reloadVersion.current) return;
      const msg = describeLoadError(e);
      setProjectState(null);
      setRightSidebarMode(null);
      setLoad({ nav: null, pages: [], loading: false, error: msg });
    }
  }, [clearWorkflowResult, lang, projectId, selectedProject, studioHost]);

  // When projectId changes, reset activeId
  useEffect(() => {
    setActiveId(null);
    setRightSidebarMode(null);
    pendingLanguagePageSlugRef.current = null;
  }, [projectId]);

  useEffect(() => {
    if (isProjectLocked) {
      return;
    }

    const url = new URL(window.location.href);
    if (projectId) {
      url.searchParams.set('p', projectId);
    } else {
      url.searchParams.delete('p');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, [isProjectLocked, projectId]);

  useEffect(() => {
    if (isProjectLocked) {
      return;
    }

    const url = new URL(window.location.href);
    if (activeId) {
      url.searchParams.set('page', activeId);
    } else {
      url.searchParams.delete('page');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, [isProjectLocked, activeId]);

  // A draft belongs to one project root and language. Drop the outgoing
  // controls before any passive loads or debounced writes for the new scope.
  useLayoutEffect(() => {
    if (currentScope.current === scope) return;
    if (currentScope.current.projectId !== scope.projectId || currentScope.current.path !== scope.path) {
      setProjectState(null);
      savedTopNavRef.current = [];
      setProjectSaveError(null);
      setProjectDirty(false);
    }
    currentScope.current = scope;
    reloadVersion.current++;
    setActiveId(null);
    setActive(null);
    setActiveLoading(false);
    setDirty(false);
    setSaveError(null);
    setNavDraft(null);
    setNavDirty(false);
    setNavSaveError(null);
    setCreateMenuOpen(false);
    setSidebarCreateDialog(null);
    setLoad({ nav: null, pages: [], loading: !!scope.projectId, error: null });
    setRightSidebarMode(current => current === 'page' ? null : current);
  }, [scope]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!activeId) {
      setActive(null);
      setActiveLoading(false);
      setRightSidebarMode((current) => (current === 'page' ? null : current));
      return;
    }
    if (!lang) {
      setActive(null);
      setActiveLoading(false);
      return;
    }
    if (pendingLanguagePageSlugRef.current) {
      setActive(null);
      setActiveLoading(false);
      return;
    }
    let cancelled = false;
    setActiveLoading(true);
    if (!selectedProject?.path) {
      setActive(null);
      setActiveLoading(false);
      return;
    }
    studioHost.getPage(lang, activeId, projectId, selectedProject.path)
      .then((p) => {
        if (cancelled) return;
        setActive(p);
        setActiveLoading(false);
        setDirty(false);
      })
      .catch(() => {
        if (cancelled) return;
        setActive(null);
        setActiveLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [lang, activeId, projectId, selectedProject, studioHost]);

  const title = active?.title ?? 'No page selected';

  const filteredPages = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return load.pages;
    return load.pages.filter((p) => `${p.title} ${p.slug}`.toLowerCase().includes(q));
  }, [filter, load.pages]);

  const validation = useMemo(() => validateStudioNavAndPages(navDraft, load.pages, load.issues), [navDraft, load.pages, load.issues]);
  const currentTheme = useMemo(
    () => (projectState ? docsThemeRegistry[projectState.themeId] ?? null : null),
    [projectState],
  );
  const configuredTopNavEntries = useMemo(
    () =>
      (projectState?.topNavItems ?? []).filter(isVisibleTopNavItem).map((item) => ({
        item,
        label: resolveTopNavLabel(item.label, lang ?? projectState?.defaultLanguage ?? 'en'),
      })),
    [lang, projectState],
  );
  const fallbackTopNavEntries = useMemo(
    () =>
      (navDraft?.items ?? [])
        .flatMap((item) =>
          (item.type === 'section' || item.type === 'folder') && item.id
            ? [
                {
                  item: {
                    id: `studio-top-nav-${item.id}`,
                    type: 'nav-group' as const,
                    groupId: item.id,
                    label: item.title,
                  },
                  label: item.title,
                },
              ]
            : [],
        ),
    [navDraft],
  );
  const topNavEntries = configuredTopNavEntries.length > 0 ? configuredTopNavEntries : fallbackTopNavEntries;
  const topNavGroupEntries = useMemo(
    () =>
      topNavEntries.filter(
        (entry): entry is typeof entry & { item: Extract<ProjectSiteTopNavItem, { type: 'nav-group' }> } =>
          entry.item.type === 'nav-group',
      ),
    [topNavEntries],
  );
  const showStudioTopNav = !!(
    // Classic exposes header links through Reader settings, but its authoring
    // tree must stay complete even when only one announcement group is linked.
    currentTheme?.id === 'atlas-docs' &&
    currentTheme.capabilities.navigation.topNav &&
    topNavEntries.length > 0
  );
  const activePageTopNavGroupId = useMemo(() => {
    if (!navDraft || !activeId) {
      return null;
    }

    return (
      topNavGroupEntries.find((entry) => pageBelongsToGroup(navDraft.items, entry.item.groupId, activeId))?.item.groupId ?? null
    );
  }, [activeId, navDraft, topNavGroupEntries]);
  const activeStudioTopNavGroupId = showStudioTopNav ? selectedTopNavGroupId : null;
  const visibleNavDraft = useMemo(() => {
    if (!navDraft || !activeStudioTopNavGroupId) {
      return navDraft;
    }

    return filterNavigationToGroup(navDraft, activeStudioTopNavGroupId);
  }, [activeStudioTopNavGroupId, navDraft]);
  const topLevelNavGroups = useMemo(
    () =>
      (navDraft?.items ?? [])
        .flatMap((item) =>
          item.type === 'section' || item.type === 'folder'
            ? item.id
              ? [{ id: item.id, title: item.title }]
              : []
            : [],
        ),
    [navDraft],
  );
  const reviewQueue = useMemo(
    () => load.pages.filter((page) => page.review?.required && page.status !== 'published'),
    [load.pages],
  );

  useEffect(() => {
    if (!showStudioTopNav) {
      setSelectedTopNavGroupId(null);
      return;
    }

    const availableGroupIds = new Set(topNavGroupEntries.map((entry) => entry.item.groupId));
    const fallbackGroupId = topNavGroupEntries[0]?.item.groupId ?? null;

    setSelectedTopNavGroupId((current) => {
      if (current && availableGroupIds.has(current) && (!activePageTopNavGroupId || current !== activePageTopNavGroupId)) {
        return current;
      }

      if (activePageTopNavGroupId && availableGroupIds.has(activePageTopNavGroupId)) {
        return activePageTopNavGroupId;
      }

      return current && availableGroupIds.has(current) ? current : fallbackGroupId;
    });
  }, [activePageTopNavGroupId, showStudioTopNav, topNavGroupEntries]);

  // Editor autosave, explicit flush, approval and sidebar status changes
  // share one writer. A delayed response may acknowledge only its own draft.
  const onSave = useCallback(
    (next: PageDoc, action?: PageStatus | 'approve'): Promise<PageDoc | null> => {
      if (pendingPageSave.current) return pendingPageSave.current;
      const projectPath = selectedProject?.path;
      if (!lang || !projectPath || currentScope.current !== scope || next.lang !== lang || deletingRef.current) {
        return Promise.resolve(null);
      }
      const current = activeIdRef.current === next.id;
      const startTick = dirtyTickRef.current;
      if (current) lastPageAttempt.current = startTick;
      setSaving(true);
      setSaveError(null);

      const write = async () => {
        try {
          const page = current ? next : await studioHost.getPage(lang, next.id, projectId, projectPath);
          if (currentScope.current !== scope) return null;
          if (action === 'approve' && (!page.review?.required || page.review.approvedAt)) return null;
          const updated = action ? {
            ...page,
            status: action === 'approve' ? 'published' as const : action,
            ...(action === 'approve' && page.review ? {
              review: { ...page.review, approvedAt: new Date().toISOString() },
            } : {}),
            updatedAt: new Date().toISOString(),
          } : page;
          if (updated.status === 'published' && updated.review?.required && !updated.review.approvedAt) {
            throw new Error('This revision requires review. Choose In Review to save it without publishing, or approve the revision.');
          }
          const saved = await studioHost.savePage(lang, updated, projectId, projectPath);
          if (currentScope.current !== scope) return null;
          pageListVersion.current++;
          setLoad(state => ({ ...state, pages: upsertPageInList(state.pages, saved) }));
          if (!current || activeIdRef.current !== saved.id) return saved;
          if (dirtyTickRef.current !== startTick) {
            // Keep typing that happened during a status change. Never carry
            // an approval across revisions or revive a cleared approval.
            if (action && action !== 'approve') {
              setActive(draft => {
                if (!draft || draft.id !== saved.id || draft.status !== page.status) return draft;
                if (saved.status === 'published' && draft.review?.required && !draft.review.approvedAt) return draft;
                return { ...draft, status: saved.status };
              });
            }
            return null;
          }
          activeRef.current = saved;
          dirtyRef.current = false;
          setActive(saved);
          setDirty(false);
          return saved;
        } catch (error) {
          if (currentScope.current === scope) setSaveError(error instanceof Error ? error.message : 'Failed to save page');
          return null;
        }
      };
      pendingPageSave.current = write().finally(() => {
        pendingPageSave.current = null;
        setSaving(false);
      });
      return pendingPageSave.current;
    },
    [lang, projectId, scope, selectedProject, studioHost],
  );

  const onSaveNav = useCallback(async () => {
    if (!navDraft || !lang || savingNavRef.current || scope !== currentScope.current) return;
    if (navDirtyTick !== navDirtyTickRef.current) return;
    const revision = navDirtyTick;
    lastNavAttempt.current = revision;
    if (validation.errors.length) {
      setNavSaveError(validation.errors[0] ?? 'Navigation validation failed');
      return;
    }
    if (!selectedProject?.path) {
      setNavSaveError('Reopen the project root to continue.');
      return;
    }
    savingNavRef.current = true;
    setSavingNav(true);
    setNavSaveError(null);
    try {
      pendingNavSave.current = studioHost.saveNavigation(lang, navDraft, projectId, selectedProject.path);
      const saved = await pendingNavSave.current;
      if (scope !== currentScope.current) return;
      setLoad(current => ({ ...current, nav: saved }));
      if (navDirtyTickRef.current !== revision) return;
      navDirtyRef.current = false;
      setNavDraft(saved);
      setNavDirty(false);
      return saved;
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to save navigation';
      if (scope === currentScope.current && navDirtyTickRef.current === revision) setNavSaveError(msg);
    } finally {
      pendingNavSave.current = null;
      savingNavRef.current = false;
      setSavingNav(false);
    }
  }, [lang, navDraft, navDirtyTick, validation.errors, projectId, scope, selectedProject, studioHost]);

  const changeProjectSettings = useCallback((patch: Parameters<typeof applyProjectPatch>[1]) => {
    setProjectState((current) => (current ? applyProjectPatch(current, patch) : current));
    setProjectSaveError(null);
    setProjectDirty(true);
    setProjectDirtyTick((tick) => tick + 1);
  }, []);

  const undoTopNavigation = () => changeProjectSettings({ topNavItems: savedTopNavRef.current });

  const onSaveProject = useCallback(async () => {
    if (!projectState || projectSavingRef.current || savingNavRef.current || navDirtyRef.current || deletingRef.current) return;
    if (scope !== currentScope.current || projectDirtyTick !== projectDirtyTickRef.current || creatingRef.current) return;
    if (removingLanguage && (dirtyRef.current || pendingPageSave.current)) return;
    const revision = projectDirtyTick;
    lastProjectAttempt.current = revision;
    for (const item of projectState.topNavItems) {
      if (typeof item.label === 'string') continue;
      const missing = Object.entries(item.label).find(([, label]) => typeof label === 'string' && !label.trim());
      if (missing) {
        setProjectSaveError(`Complete the top navigation label for ${missing[0]} before saving.`);
        return;
      }
    }
    if (projectState.topNavItems.some(
      (item) => item.type === 'external' && !isTopNavDestination(item.href.trim()) &&
        !savedTopNavRef.current.some((previous) =>
          previous.type === 'external' && previous.id === item.id && previous.href === item.href),
    )) {
      setProjectSaveError('Complete or remove the invalid top navigation URL before saving.');
      return;
    }
    if (!selectedProject?.path) {
      setProjectSaveError('Reopen the project root to continue.');
      return;
    }
    projectSavingRef.current = true;
    setProjectSaving(true);
    setProjectSaveError(null);
    try {
      const branding = {
        ...(projectState.siteTitle.trim() ? { siteTitle: projectState.siteTitle.trim() } : {}),
        ...(projectState.homeLabel.trim() ? { homeLabel: projectState.homeLabel.trim() } : {}),
        ...(projectState.faviconSrc.trim() ? { faviconSrc: projectState.faviconSrc.trim() } : {}),
        ...(projectState.logoSrc.trim() ? { logoSrc: projectState.logoSrc.trim() } : {}),
        ...(projectState.logoAlt.trim() ? { logoAlt: projectState.logoAlt.trim() } : {}),
      };
      const patch: StudioProjectSettingsPatch = {
        name: projectState.name,
        languages: projectState.languages,
        defaultLanguage: projectState.defaultLanguage,
        site: {
          url: projectState.siteUrl.trim(),
          theme: {
            id: projectState.themeId,
            ...(Object.keys(branding).length > 0 ? { branding } : {}),
            chrome: projectState.showSearch ? {} : { showSearch: false },
            colors: {
              ...(projectState.primaryColor.trim() ? { primary: projectState.primaryColor.trim() } : {}),
              ...(projectState.primaryForegroundColor.trim()
                ? { primaryForeground: projectState.primaryForegroundColor.trim() }
                : {}),
              ...(projectState.accentColor.trim() ? { accent: projectState.accentColor.trim() } : {}),
              ...(projectState.accentForegroundColor.trim()
                ? { accentForeground: projectState.accentForegroundColor.trim() }
                : {}),
              ...(projectState.sidebarActiveColor.trim()
                ? { sidebarActive: projectState.sidebarActiveColor.trim() }
                : {}),
              ...(projectState.sidebarActiveForegroundColor.trim()
                ? { sidebarActiveForeground: projectState.sidebarActiveForegroundColor.trim() }
                : {}),
            },
            codeTheme: projectState.codeTheme,
          },
          navigation: {
            topNav: projectState.topNavItems,
          },
        },
        build: projectState.outputDir.trim()
          ? {
              outputDir: projectState.outputDir.trim(),
            }
          : {},
      };
      const response: StudioProjectResponse = await studioHost.updateProject(patch, projectId, selectedProject.path);
      savedTopNavRef.current = response.config.site.navigation?.topNav ?? [];
      const apiSourcesResponse = await studioHost.replaceApiSources(
        sanitizeApiSourcesForSave(projectState.apiSources),
        projectId,
        selectedProject.path,
      );
      if (projectDirtyTickRef.current !== revision) return;
      setProjectState((current) =>
        current
          ? {
              ...current,
              name: response.config.name,
              defaultLanguage: response.config.defaultLanguage,
              languages: response.config.languages,
              themeId: response.config.site.theme.id,
              siteTitle: response.config.site.theme.branding?.siteTitle ?? '',
              homeLabel: response.config.site.theme.branding?.homeLabel ?? '',
              faviconSrc: response.config.site.theme.branding?.faviconSrc ?? '',
              logoSrc: response.config.site.theme.branding?.logoSrc ?? '',
              logoAlt: response.config.site.theme.branding?.logoAlt ?? '',
              showSearch: response.config.site.theme.chrome?.showSearch ?? true,
              primaryColor: response.config.site.theme.colors?.primary ?? '',
              primaryForegroundColor: response.config.site.theme.colors?.primaryForeground ?? '',
              accentColor: response.config.site.theme.colors?.accent ?? '',
              accentForegroundColor: response.config.site.theme.colors?.accentForeground ?? '',
              sidebarActiveColor: response.config.site.theme.colors?.sidebarActive ?? '',
              sidebarActiveForegroundColor: response.config.site.theme.colors?.sidebarActiveForeground ?? '',
              codeTheme: response.config.site.theme.codeTheme ?? 'github-dark',
              topNavItems: response.config.site.navigation?.topNav ?? [],
              authoringTemplates: listResolvedProjectPageTemplates(response.config),
              apiSources: apiSourcesResponse.sources,
              outputDir: response.config.build?.outputDir ?? '',
              siteUrl: response.config.site?.url ?? '',
              projectId: current.projectId,
            }
          : current,
      );
      setProjectDirty(false);
      if (!response.config.languages.includes(lang ?? response.config.defaultLanguage)) {
        setLang(response.config.defaultLanguage);
        return; // The new scope performs its own reload.
      }
      await reload();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Failed to save project settings';
      if (projectDirtyTickRef.current === revision) setProjectSaveError(msg);
    } finally {
      projectSavingRef.current = false;
      setProjectSaving(false);
    }
  }, [lang, projectId, projectDirtyTick, projectState, reload, removingLanguage, scope, selectedProject, studioHost]);

  useEffect(() => {
    if (!navDirty || savingNav || deleting || lastNavAttempt.current === navDirtyTick) return;
    const scheduledTick = navDirtyTick;
    const timer = setTimeout(() => {
      if (navDirtyRef.current && navDirtyTickRef.current === scheduledTick) {
        onSaveNav();
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [navDirty, navDirtyTick, onSaveNav, savingNav, deleting]);

  dirtyRef.current = dirty;
  dirtyTickRef.current = dirtyTick;
  activeRef.current = active;
  onSaveRef.current = onSave;
  useEffect(() => {
    if (!dirty || saving || deleting || lastPageAttempt.current === dirtyTick) return;
    const scheduledTick = dirtyTick;
    const timer = setTimeout(() => {
      if (dirtyRef.current && activeRef.current && dirtyTickRef.current === scheduledTick) {
        onSave(activeRef.current);
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [dirty, dirtyTick, onSave, saving, deleting]);

  const changeActivePage = useCallback(
    async (nextActiveId: string | null) => {
      if (nextActiveId && load.issues?.some((issue) => issue.pageId === nextActiveId || issue.file === nextActiveId + '.json')) return false;
      if (!(await flushDirtyActive()) || scope !== currentScope.current || deletingRef.current) return false;
      if (nextActiveId !== activeIdRef.current) {
        setActive(null);
        setActiveLoading(!!nextActiveId);
        setSaveError(null);
      }
      setActiveId(nextActiveId);
      return true;
    },
    [flushDirtyActive, load.issues, scope],
  );

  useEffect(() => {
    if (!projectDirty || projectSaving || navDirty || savingNav || creating || deleting || lastProjectAttempt.current === projectDirtyTick) return;
    if (removingLanguage && (dirty || saving)) return;
    const scheduledTick = projectDirtyTick;
    const timer = setTimeout(() => {
      if (projectDirtyRef.current && projectDirtyTickRef.current === scheduledTick) {
        void onSaveProject();
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [navDirty, savingNav, projectDirty, projectDirtyTick, onSaveProject, projectSaving, removingLanguage, dirty, saving, creating, deleting]);

  const onCreate = useCallback((type: 'page' | 'group' | 'link') => {
    setCreateMenuOpen(false);
    setSidebarCreateDialog({ type });
  }, []);

  const sidebarCreateDialogConfig = useMemo(() => {
    if (!sidebarCreateDialog) {
      return null;
    }

    if (sidebarCreateDialog.type === 'page') {
      return {
        kind: 'page' as const,
        title: 'Add Page',
        description: 'Create a new page and add it to the root of the left navigation.',
        submitLabel: 'Create Page',
        initialValues: {
          title: 'Untitled',
          slug: 'getting-started/new-page',
        },
      };
    }

    if (sidebarCreateDialog.type === 'group') {
      return {
        kind: 'group' as const,
        title: 'Add Group',
        description: 'Create a new top-level group in the left navigation.',
        submitLabel: 'Create Group',
        allowGroupId: true,
        initialValues: {
          title: 'Group',
        },
      };
    }

    return {
      kind: 'link' as const,
      title: 'Add Link',
      description: 'Add an external link to the root of the left navigation.',
      submitLabel: 'Create Link',
      initialValues: {
        title: 'Link',
        href: 'https://',
      },
    };
  }, [sidebarCreateDialog]);

  const addPage = useCallback(async (write: () => Promise<PageDoc>) => {
    if (scope !== currentScope.current || creatingRef.current || deletingRef.current) return null;
    creatingRef.current = true;
    setCreating(true);
    try {
      const created = await write();
      if (currentScope.current !== scope || created.lang !== scope.lang) return null;
      pageListVersion.current++;
      setLoad(current => ({
        ...current,
        pages: sortPagesBySlug(upsertPageInList(current.pages, created)),
      }));
      void changeActivePage(created.id);
      return created;
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }, [changeActivePage, scope]);

  const handleSidebarCreateSubmit = useCallback(
    async (values: NavigationItemDialogValues) => {
      if (!lang) {
        throw new Error('Select a language first.');
      }
      if (!isConnected || !navDraft) {
        throw new Error('Navigation is not loaded yet.');
      }

      if (sidebarCreateDialog?.type === 'group') {
        const id = values.groupId || slugifyGroupId(values.title);
        if (navDraft.items.some((item) => (item.type === 'section' || item.type === 'folder') && item.id === id)) {
          throw new Error('This group ID already exists in the current language. Choose another ID.');
        }
        const newGroup = {
          type: 'section' as const,
          id,
          title: values.title,
          children: [],
        };
        setNavDraft({
          ...navDraft,
          items: [...navDraft.items, newGroup],
        });
        setNavDirty(true);
        setNavDirtyTick((tick) => tick + 1);
        return;
      }

      if (sidebarCreateDialog?.type === 'link') {
        setNavDraft({
          ...navDraft,
          items: [...navDraft.items, { type: 'link', title: values.title, href: values.href }],
        });
        setNavDirty(true);
        setNavDirtyTick((tick) => tick + 1);
        return;
      }

      if (!selectedProject?.path) {
        throw new Error('Reopen the project root to continue.');
      }

      const created = await addPage(() => studioHost.createPage(
        lang,
        { slug: values.slug, title: values.title || 'Untitled' },
        projectId,
        selectedProject.path,
      ));
      if (!created) return;
      setNavDraft(current => current ? {
        ...current,
        items: [...current.items, { type: 'page', pageId: created.id }],
      } : current);
      setNavDirty(true);
      setNavDirtyTick((tick) => tick + 1);
    },
    [addPage, isConnected, lang, navDraft, projectId, selectedProject, sidebarCreateDialog, studioHost],
  );

  const createPageForNavigation = useCallback(
    async (input: { slug: string; title: string }) => {
      if (!lang || !selectedProject?.path) {
        return null;
      }

      return addPage(() => studioHost.createPage(
        lang,
        { slug: input.slug.trim(), title: input.title.trim() },
        projectId,
        selectedProject.path,
      ));
    },
    [addPage, lang, projectId, selectedProject, studioHost],
  );

  const openPageSettings = useCallback(async (pageId: string) => {
    if (!load.pages.some((page) => page.id === pageId)) return;
    if (await changeActivePage(pageId)) setRightSidebarMode('page');
  }, [changeActivePage, load.pages]);

  const toggleProjectSettings = useCallback(() => {
    setRightSidebarMode((current) => (current === 'project' ? null : 'project'));
  }, []);

  const closeRightSidebar = useCallback(() => {
    setRightSidebarMode(null);
  }, []);

  const handleTopNavGroupSelect = useCallback(
    (groupId: string) => {
      setSelectedTopNavGroupId(groupId);
      if (!navDraft) {
        return;
      }

      if (activeId && pageBelongsToGroup(navDraft.items, groupId, activeId)) {
        return;
      }

      const nextPageId = findFirstPageIdInGroup(navDraft.items, groupId);
      if (nextPageId) {
        void changeActivePage(nextPageId);
        setRightSidebarMode(null);
      }
    },
    [activeId, changeActivePage, navDraft],
  );

  const runPreview = useCallback(async () => {
    if (!selectedProject?.path) {
      clearWorkflowResult(undefined, { clearHistory: true });
      setWorkflowError('Reopen the project root to continue.');
      setWorkflowResultAction('preview');
      return;
    }

    setWorkflowBusy('preview');
    setWorkflowStartedAt(Date.now());
    clearWorkflowResult();
    try {
      const result: StudioPreviewResponse = await studioHost.runPreview(projectId, selectedProject.path);
      const targetUrl = new URL(result.previewUrl ?? result.docsPath, window.location.href).toString();
      const success: WorkflowSuccess = {
        type: 'preview',
        message: `Preview ready: ${targetUrl}`,
        previewUrl: targetUrl,
      };
      setWorkflowMessage(success.message);
      setWorkflowSuccess(success);
      persistWorkflowResult('preview', { success });
    } catch (e: unknown) {
      clearWorkflowResult();
      setWorkflowError(e instanceof Error ? e.message : 'Preview workflow failed');
      persistWorkflowResult('preview', { error: e instanceof Error ? e.message : 'Preview workflow failed' });
    } finally {
      setWorkflowBusy(null);
      setWorkflowStartedAt(null);
    }
  }, [clearWorkflowResult, persistWorkflowResult, projectId, selectedProject, studioHost]);

  const onDeletePageById = useCallback(async (pageId: string) => {
    if (!lang || !selectedProject?.path || creatingRef.current || deletingRef.current) return;
    const target = activeRef.current?.id === pageId ? activeRef.current : load.pages.find(page => page.id === pageId);
    if (!target) return;
    const detail = target.status === 'published'
      ? 'It will no longer appear in the next preview/build.'
      : 'This action cannot be undone for this language.';
    if (!window.confirm(
      `Delete page "${target.title}"? All navigation references in this language will be removed. ${detail}`,
    )) return;

    deletingRef.current = true;
    setDeleting(true);
    try {
      if (pendingPageSave.current && !(await pendingPageSave.current)) return;
      // Wait for any earlier tree write, then flush the latest revision.
      // Delete must not mark unrelated local changes as saved.
      if (pendingNavSave.current) await pendingNavSave.current;
      if (navDirtyRef.current && !(await onSaveNav())) return;
      if (currentScope.current !== scope) return;
      const deleted: DeletePageResponse = await studioHost.deletePage(lang, pageId, projectId, selectedProject.path);
      if (currentScope.current !== scope) return;
      const cleanedNav = navDraft
        ? { ...navDraft, items: removePageRefsFromNav(navDraft.items, deleted.pageId).items }
        : null;
      pageListVersion.current++;
      setNavDirtyTick(tick => tick + 1);
      setLoad(current => ({
        ...current,
        pages: current.pages.filter(page => page.id !== deleted.pageId),
        nav: cleanedNav ?? current.nav,
      }));
      setNavDraft(cleanedNav);
      setNavSaveError(null);
      if (activeIdRef.current === deleted.pageId) {
        const nextActive = sortPagesBySlug(load.pages.filter(page => page.id !== deleted.pageId))[0] ?? null;
        setActiveId(nextActive?.id ?? null);
        setActive(null);
        setRightSidebarMode(null);
        setDirty(false);
        setSaveError(null);
      }
      clearWorkflowResult(undefined, { clearHistory: true });
    } catch (e: unknown) {
      setSaveError(e instanceof Error ? e.message : 'Failed to delete page');
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }, [clearWorkflowResult, lang, load.pages, navDraft, onSaveNav, projectId, scope, selectedProject, studioHost]);

  const changePageStatus = useCallback(async (pageId: string, action: PageStatus | 'approve') => {
    if (pendingPageSave.current && !(await pendingPageSave.current)) return;
    if (scope !== currentScope.current || deletingRef.current) return;
    const target = activeIdRef.current === pageId
      ? activeRef.current
      : load.pages.find(page => page.id === pageId);
    if (!target || target.id !== pageId || target.status === action) return;

    if (action === 'published' && target.review?.required && !target.review.approvedAt) {
      window.alert('This page requires an explicit review approval before it can be published.');
      return;
    }
    if (action === 'published' && !window.confirm(
      'Publishing makes this page visible in the next reader build, search index, llms.txt, and MCP artifacts. Continue?',
    )) return;
    if (target.status === 'published' && action !== 'approve' &&
        !window.confirm('Moving this page out of published will remove it from the next public build. Continue?')) return;
    await onSave(target, action);
  }, [load.pages, onSave, scope]);

  const onDuplicatePageById = useCallback(async (pageId: string) => {
    if (!lang || !selectedProject?.path) {
      return;
    }

    const source = load.pages.find((p) => p.id === pageId);
    if (!source) {
      return;
    }

    try {
      const saved = await addPage(async () => {
        const fullPage = activeRef.current?.id === pageId
          ? activeRef.current
          : await studioHost.getPage(lang, pageId, projectId, selectedProject.path);
        const slug = createCopySlug(fullPage.slug, load.pages);
        return studioHost.savePage(lang, {
          ...fullPage,
          id: derivePageIdFromSlug(slug),
          slug,
          title: `${fullPage.title} Copy`,
          status: 'draft',
          review: undefined,
          updatedAt: new Date().toISOString(),
        }, projectId, selectedProject.path);
      });
      if (!saved) return;
      setNavDraft(current => {
        if (!current) return null;
        const inserted = insertPageAfterSource(current.items, pageId, saved.id);
        return {
          ...current,
          items: inserted.inserted ? inserted.items : [...current.items, { type: 'page', pageId: saved.id }],
        };
      });
      setNavDirty(true);
      setNavDirtyTick((tick) => tick + 1);
    } catch (e: unknown) {
      setSaveError(e instanceof Error ? e.message : 'Failed to duplicate page');
    }
  }, [addPage, lang, load.pages, projectId, selectedProject, studioHost]);


  const runBuild = useCallback(async () => {
    if (!selectedProject?.path) {
      clearWorkflowResult(undefined, { clearHistory: true });
      setWorkflowError('Reopen the project root to continue.');
      setWorkflowResultAction('build');
      return;
    }
    setWorkflowBusy('build');
    setWorkflowStartedAt(Date.now());
    clearWorkflowResult();
    try {
      const result: StudioBuildResponse = await studioHost.runBuild(projectId, selectedProject.path);
      const summary = result.languages.map((entry) => `${entry.lang}:${entry.publishedPages}`).join(', ');
      const success: WorkflowSuccess = {
        type: 'build',
        message: `Build validated -> ${result.artifactRoot} (${summary})`,
        artifactRoot: result.artifactRoot,
      };
      setWorkflowMessage(success.message);
      setWorkflowSuccess(success);
      persistWorkflowResult('build', { success });
    } catch (e: unknown) {
      const errorMessage = e instanceof Error ? e.message : 'Build workflow failed';
      clearWorkflowResult();
      setWorkflowError(errorMessage);
      persistWorkflowResult('build', { error: errorMessage });
    } finally {
      setWorkflowBusy(null);
      setWorkflowStartedAt(null);
    }
  }, [clearWorkflowResult, persistWorkflowResult, projectId, selectedProject, studioHost]);

  const triggerWorkflowAction = useCallback(
    async (action: WorkflowAction) => {
      if (action === 'build') {
        await runBuild();
        return;
      }

      await runPreview();
    },
    [runBuild, runPreview],
  );

  const executeCurrentWorkflowAction = useCallback(async () => {
    setWorkflowMenuOpen(false);
    await triggerWorkflowAction(workflowAction);
  }, [triggerWorkflowAction, workflowAction]);

  const selectWorkflowAction = useCallback(
    (action: WorkflowAction) => {
      setWorkflowAction(action);
      setWorkflowMenuOpen(false);
    },
    [setWorkflowAction, setWorkflowMenuOpen],
  );

  const handleLanguageChange = useCallback(
    async (value: string) => {
      const nextLang = value as DocsLang;
      if (nextLang === lang || languageChangeBlocked || !(await flushDirtyActive())) return;
      if (navDirtyRef.current || savingNavRef.current || projectDirtyRef.current || projectSavingRef.current ||
          creatingRef.current || deletingRef.current) return;
      pendingLanguagePageSlugRef.current = activeRef.current?.slug ?? null;
      setLang(nextLang);
    },
    [flushDirtyActive, lang, languageChangeBlocked],
  );

  const handleDesktopMenuAction = useCallback(
    async (action: DesktopMenuAction) => {
      if (action === 'open-project') {
        await handleOpenFolder();
        return;
      }

      if (action === 'new-page') {
        if (!projectId) {
          await handleOpenFolder();
          return;
        }

        setCreateMenuOpen(false);
        setSidebarCreateDialog({ type: 'page' });
        return;
      }

      if (action === 'save') {
        if (dirty && active) {
          await onSave(active);
        }

        if (navDirty && navDraft) {
          await onSaveNav();
        }

        if (projectDirty && projectState) {
          await onSaveProject();
        }
      }
    },
    [active, dirty, handleOpenFolder, navDirty, navDraft, onSave, onSaveNav, onSaveProject, projectDirty, projectId, projectState],
  );

  useEffect(() => {
    if (bootContext.mode !== 'desktop') {
      return;
    }

    return onNativeDesktopMenuAction((action) => {
      void handleDesktopMenuAction(action);
    });
  }, [bootContext.mode, handleDesktopMenuAction]);

  // Story 13.5: first-launch onboarding precedes the welcome-screen ONLY for a genuine
  // fresh start — non-locked runtime, no project, no recent projects, not yet completed.
  // In cli/locked boot `projectId` is set, so neither this nor the welcome-screen renders.
  if (!projectId && !onboardingComplete && !isProjectLocked && bootContext.canManageRecentProjects && recentProjects.length === 0) {
    return (
      <OnboardingStepper
        onComplete={() => {
          try {
            window.localStorage.setItem('anydocs.onboarding.completed', '1');
          } catch {
            // non-fatal — proceed to the welcome screen regardless
          }
          setOnboardingComplete(true);
        }}
        onSkip={() => {
          try {
            window.localStorage.setItem('anydocs.onboarding.completed', '1');
          } catch {
            // non-fatal
          }
          setOnboardingComplete(true);
        }}
      />
    );
  }

  if (!projectId) {
    return (
      <WelcomeScreen
        recentProjects={recentProjects}
        isOpeningFolder={isOpeningFolder}
        supportsNativeDirectoryPicker={hasNativeDirectoryPicker()}
        allowExternalProjectOpen={bootContext.canOpenExternalProject}
        allowRecentProjects={bootContext.canManageRecentProjects}
        allowProjectCreate={bootContext.mode === 'desktop'}
        onOpenProject={(projectPath) => handleOpenFolder(projectPath)}
        onCreateProject={(projectPath) => handleCreateProject(projectPath)}
        onSelectProject={(project) => void handleProjectSelect(project)}
        onRemoveProject={handleRecentProjectRemove}
      />
    );
  }

  const shellInner = (
    <div className="studio-ax relative flex h-full min-w-0 flex-1 flex-col overflow-hidden bg-fd-background text-fd-foreground">
      {/* Top Navigation Bar */}
      <header className="flex h-12 items-center justify-between gap-4 border-b border-fd-border px-4 shrink-0">
        <div className="flex min-w-0 items-center gap-4">
          <div className="min-w-0">
            <span
              className="block truncate text-sm font-semibold"
              title={projectState?.projectRoot || selectedProject?.path || undefined}
            >
              {projectState?.name || selectedProject?.name || 'No Project'}
            </span>
          </div>
          {isProjectLocked ? null : (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              onClick={() => void handleCloseProject()}
              title="Close Project"
              data-testid="studio-close-project-button"
            >
              <X className="size-4" />
            </Button>
          )}
        </div>

        {showStudioTopNav ? (
          <nav className="flex min-w-0 flex-1 items-center justify-center gap-1 overflow-x-auto px-2">
            {topNavEntries.map(({ item, label }) => {
              if (item.type === 'external') {
                return (
                  <a
                    key={item.id}
                    href={item.href}
                    target={item.openInNewTab ? '_blank' : undefined}
                    rel={item.openInNewTab ? 'noopener noreferrer' : undefined}
                    className="inline-flex h-9 shrink-0 items-center rounded-lg border border-transparent px-3 text-sm text-fd-muted-foreground transition hover:bg-fd-muted hover:text-fd-foreground"
                  >
                    {label}
                  </a>
                );
              }

              const active = item.groupId === activeStudioTopNavGroupId;

              return (
                <button
                  key={item.id}
                  type="button"
                  className={cn(
                    'inline-flex h-9 shrink-0 items-center rounded-lg border px-3 text-sm transition',
                    active
                      ? 'border-fd-border bg-fd-card font-semibold text-fd-foreground shadow-sm'
                      : 'border-transparent text-fd-muted-foreground hover:bg-fd-muted hover:text-fd-foreground',
                  )}
                  onClick={() => handleTopNavGroupSelect(item.groupId)}
                  data-testid={`studio-top-nav-${item.groupId}`}
                >
                  {label}
                </button>
              );
            })}
          </nav>
        ) : (
          <div className="flex-1" />
        )}

        <div className="flex items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-9 w-9"
            onClick={() => setSettingsScreenOpen(true)}
            title="Settings"
            data-testid="studio-open-settings"
          >
            <Settings className="size-4 text-slate-500" />
          </Button>
          <div className="flex items-center overflow-hidden rounded-lg border border-fd-border bg-fd-card shadow-sm">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-9 w-9 rounded-none border-0"
              onClick={() => setLeftSidebarOpen(!leftSidebarOpen)}
              title={leftSidebarOpen ? 'Hide Sidebar' : 'Show Sidebar'}
              data-testid="studio-toggle-left-sidebar"
            >
              {leftSidebarOpen ? <SidebarClose className="size-4 text-slate-500" /> : <SidebarOpen className="size-4 text-slate-500" />}
            </Button>
            <div className="h-9 w-px bg-fd-border" />
            <div className="relative">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(
                  'h-9 w-9 rounded-none border-0',
                  workspaceToolsOpen ? 'bg-fd-muted text-fd-foreground' : '',
                )}
                aria-label={workspaceToolsOpen ? 'Close Workspace tools' : 'Open Workspace tools'}
                aria-expanded={workspaceToolsOpen}
                title="Workspace tools"
                data-testid="studio-tools-button"
                onClick={() => setWorkspaceToolsOpen((open) => !open)}
              >
                <Sparkles className="size-4 text-slate-500" />
              </Button>
              {workspaceToolsOpen ? (
                <div
                  className="absolute right-0 top-full z-50 mt-3 w-64 rounded-lg border border-fd-border bg-fd-card p-3 text-sm shadow-lg"
                  data-testid="studio-tools-menu"
                >
                  <div className="font-medium text-fd-foreground">Workspace tools</div>
                  <div className="mt-1 text-xs text-fd-muted-foreground">
                    No workspace tools are available for this runtime yet.
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          <div ref={workflowMenuRef} className="relative">
            <div className="flex items-center overflow-hidden rounded-lg bg-black text-white shadow-sm">
              <Button
                type="button"
                variant="ghost"
                className="h-9 rounded-none border-0 bg-transparent px-4 text-sm font-semibold text-white hover:bg-white/10 hover:text-white"
                onClick={() => void executeCurrentWorkflowAction()}
                disabled={workflowBusy !== null}
                data-testid="studio-workflow-action-button"
              >
                {workflowBusy === workflowAction ? (
                  <Loader2 className="mr-2 size-4 animate-spin" />
                ) : workflowAction === 'build' ? (
                  <Box className="mr-2 size-4" />
                ) : (
                  <Eye className="mr-2 size-4" />
                )}
                {workflowBusy === workflowAction
                  ? `${formatWorkflowActionLabel(workflowAction)}ing...`
                  : formatWorkflowActionLabel(workflowAction)}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-9 w-9 rounded-none border-0 bg-transparent text-white hover:bg-white/10 hover:text-white"
                onClick={() => setWorkflowMenuOpen((open) => !open)}
                disabled={workflowBusy !== null}
                data-testid="studio-workflow-menu-trigger"
              >
                <ChevronDown className="size-4" />
              </Button>
            </div>
            {workflowMenuOpen ? (
              <div className="absolute left-0 top-full z-50 mt-3 w-56 rounded-2xl border border-fd-border bg-fd-card p-2 shadow-lg">
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-base text-slate-500 transition hover:bg-fd-muted"
                  onClick={() => void selectWorkflowAction('preview')}
                  data-testid="studio-preview-button"
                >
                  <Eye className="size-5" />
                  <span className="font-medium text-fd-foreground">Preview</span>
                </button>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-base text-slate-500 transition hover:bg-fd-muted"
                  onClick={() => void selectWorkflowAction('build')}
                  data-testid="studio-build-button"
                >
                  <Box className="size-5" />
                  <span className="font-medium text-fd-foreground">Build</span>
                </button>
              </div>
            ) : null}
          </div>

          <div className="h-7 w-px bg-fd-border" />

          <Button
            type="button"
            variant={rightSidebarMode === 'project' ? 'secondary' : 'ghost'}
            size="icon"
            className={cn(
              'h-9 w-9 rounded-lg border text-slate-500 shadow-none hover:bg-fd-card',
              rightSidebarMode === 'project' ? 'border-fd-border bg-fd-card text-fd-foreground' : 'border-transparent',
            )}
            onClick={toggleProjectSettings}
            aria-label={rightSidebarMode === 'project' ? 'Close Project Settings' : 'Open Project Settings'}
            aria-pressed={rightSidebarMode === 'project'}
            title={rightSidebarMode === 'project' ? 'Hide Project Settings' : 'Show Project Settings'}
            disabled={!projectState}
            data-testid="studio-open-project-settings-button"
          >
            <Settings className="size-4" />
          </Button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Column: File Tree */}
        {leftSidebarOpen && (
          <aside inert={lockDocument} className="flex min-h-0 w-64 shrink-0 flex-col border-r border-fd-border bg-fd-card" data-testid="studio-pages-sidebar">
            <div className="h-10 flex items-center justify-between border-b border-fd-border px-4 shrink-0">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-xs font-semibold tracking-wider text-fd-muted-foreground">PAGES</span>
                <div className="flex items-center gap-0.5 rounded-md bg-fd-muted/50 p-0.5">
                  <button
                    type="button"
                    onClick={() => setLeftRailView('navigation')}
                    className={cn(
                      'rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide',
                      leftRailView === 'navigation' ? 'bg-fd-background text-fd-foreground shadow-sm' : 'text-fd-muted-foreground hover:text-fd-foreground',
                    )}
                    data-testid="studio-rail-view-navigation"
                  >
                    Nav
                  </button>
                  <button
                    type="button"
                    onClick={() => setLeftRailView('files')}
                    className={cn(
                      'rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide',
                      leftRailView === 'files' ? 'bg-fd-background text-fd-foreground shadow-sm' : 'text-fd-muted-foreground hover:text-fd-foreground',
                    )}
                    data-testid="studio-rail-view-files"
                  >
                    Files
                  </button>
                </div>
              </div>
              <div className="relative">
                <Button
                  type="button"
                  className="w-6 h-6 p-0 bg-black dark:bg-slate-100 text-white dark:text-black hover:opacity-80"
                  onClick={() => setCreateMenuOpen(!createMenuOpen)}
                  disabled={!isConnected || !navDraft || creating}
                  data-testid="studio-create-menu-trigger"
                >
                  <Plus className="size-4" />
                </Button>
                {createMenuOpen && isConnected && navDraft && (
                  <div className="absolute right-0 top-full mt-1 w-40 rounded-lg border border-fd-border bg-fd-popover p-1 shadow-md z-50">
                    <button
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-fd-muted"
                      onClick={() => onCreate('page')}
                      data-testid="studio-create-page-button"
                    >
                      <FileText className="size-4" />
                      Add Page
                    </button>
                    <button
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-fd-muted"
                      onClick={() => onCreate('group')}
                      data-testid="studio-create-group-button"
                    >
                      <Plus className="size-4" />
                      Add Group
                    </button>
                    <button
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-fd-muted"
                      onClick={() => onCreate('link')}
                      data-testid="studio-create-link-button"
                    >
                      <Link2 className="size-4" />
                      Add Link
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {leftRailView === 'files' ? (
                <VaultSidebar
                  pages={filteredPages}
                  activePageId={activeId}
                  lang={lang ?? projectState?.defaultLanguage ?? undefined}
                  onSelectPage={(id) => {
                    void changeActivePage(id);
                    setRightSidebarMode(null);
                  }}
                />
              ) : load.loading ? (
                <div className="flex items-center gap-2 px-2 py-3 text-sm text-fd-muted-foreground">
                  <Loader2 className="size-4 animate-spin" />
                  Loading...
                </div>
              ) : load.error ? (
                <div
                  className="m-1 rounded-lg p-3"
                  style={{
                    background: 'var(--bad-50)',
                    border: '1px solid color-mix(in oklch, var(--bad-500) 24%, transparent)',
                  }}
                  data-testid="studio-load-error"
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      fontSize: 12,
                      fontWeight: 600,
                      color: 'var(--bad-700)',
                    }}
                  >
                    <WifiOff className="size-3.5" />
                    Couldn’t open this project
                  </div>
                  <p
                    className="break-words"
                    style={{ marginTop: 6, fontSize: 11.5, lineHeight: 1.5, color: 'var(--n-600)' }}
                  >
                    {load.error}
                  </p>
                  <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
                    <button
                      type="button"
                      onClick={() => void reload()}
                      data-testid="studio-load-error-retry"
                      style={{
                        height: 26,
                        padding: '0 12px',
                        borderRadius: 'var(--r-6)',
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: 'pointer',
                        background: 'var(--n-900)',
                        color: 'var(--n-0)',
                        border: '1px solid var(--n-900)',
                        boxShadow: 'var(--sh-1)',
                      }}
                    >
                      Retry
                    </button>
                    {isProjectLocked ? null : (
                      <button
                        type="button"
                        onClick={() => void handleCloseProject()}
                        style={{
                          height: 26,
                          padding: '0 12px',
                          borderRadius: 'var(--r-6)',
                          fontSize: 12,
                          fontWeight: 500,
                          cursor: 'pointer',
                          background: 'var(--n-50)',
                          color: 'var(--n-800)',
                          border: '1px solid color-mix(in oklch, var(--n-800) 10%, transparent)',
                          boxShadow: 'var(--sh-1)',
                        }}
                      >
                        Close project
                      </button>
                    )}
                  </div>
                </div>
              ) : visibleNavDraft ? (
                <div className="space-y-2">
                  {load.issues?.length ? (
                    <div role="alert" className="rounded-lg border border-fd-border p-2 text-xs wrap-anywhere">
                      <p>Repair these files to edit them. Other pages are still available.</p>
                      <ul className="mt-1">
                        {load.issues.map((issue) => (
                          <li key={issue.file}>
                            {issue.file} · {issue.reason === 'json' ? 'Invalid JSON' :
                              issue.reason === 'metadata' ? 'Invalid page metadata' : 'Unreadable content'}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {validation.errors.length || validation.warnings.length ? (
                    <div className="rounded-lg border border-fd-border bg-fd-background p-2 text-xs">
                      {validation.errors.map((m) => (
                        <div key={m} className="text-red-600">
                          {m}
                        </div>
                      ))}
                      {validation.warnings.map((m) => (
                        <div key={m} className="text-fd-muted-foreground">
                          {m}
                        </div>
                      ))}
                    </div>
                  ) : null}
                  <NavigationComposer
                    nav={visibleNavDraft}
                    allowTopLevelGroupIds={currentTheme?.id === 'classic-docs'}
                    pages={filteredPages}
                    activePageId={activeId}
                    onSelectPage={(id) => {
                      void changeActivePage(id);
                      setRightSidebarMode(null);
                    }}
                    onOpenPageSettings={openPageSettings}
                    onCreatePage={createPageForNavigation}
                    onDeletePage={(id) => void onDeletePageById(id)}
                    onApprovePage={(id) => void changePageStatus(id, 'approve')}
                    onDuplicatePage={(id) => void onDuplicatePageById(id)}
                    onSetPageStatus={(id, nextStatus) => void changePageStatus(id, nextStatus)}
                    onChange={(next) => {
                      setNavDraft((current) => {
                        if (!current || !activeStudioTopNavGroupId) {
                          return next;
                        }

                        return replaceNavigationGroupChildren(current, activeStudioTopNavGroupId, next.items);
                      });
                      setNavDirty(true);
                      setNavDirtyTick((tick) => tick + 1);
                    }}
                  />
                </div>
              ) : (
                <div className="px-2 py-3 text-sm text-fd-muted-foreground">No data</div>
              )}
            </div>
            <div className="sticky bottom-0 z-10 shrink-0 border-t border-fd-border bg-fd-card/95 p-4 shadow-[0_-10px_24px_rgba(15,23,42,0.06)] backdrop-blur supports-[backdrop-filter]:bg-fd-card/90">
              <Select value={lang ?? ''} onValueChange={handleLanguageChange}>
                <SelectTrigger
                  className="h-11 w-full rounded-xl px-3 text-sm"
                  disabled={!projectState || languageChangeBlocked}
                  title={load.loading ? 'Loading navigation...' : languageChangeBlocked
                    ? 'Save navigation and project settings before switching languages.' : undefined}
                  data-testid="studio-language-switcher"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <Globe className="size-4 shrink-0" />
                    <SelectValue placeholder="Select language" />
                  </div>
                </SelectTrigger>
                <SelectContent>
                  {(projectState?.languages ?? []).map((language) => (
                    <SelectItem key={language} value={language}>
                      {formatLanguageLabel(language)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </aside>
        )}

        {/* Middle Column: Editor */}
        <section className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-fd-background">
          {/* Breadcrumbs */}
          <div className="h-10 border-b border-fd-border flex items-center px-6 gap-2 shrink-0">
            <span className="text-xs text-fd-muted-foreground flex items-center gap-1">
              <FileText className="size-4" />
              Documentation
            </span>
            <span className="text-xs text-fd-muted-foreground">/</span>
            <span className="text-xs font-semibold text-fd-foreground">{title}</span>
            {active?.review?.required ? (
              <Badge variant="secondary" className="ml-2">
                {active.review.approvedAt ? 'Reviewed' : 'Review Required'}
              </Badge>
            ) : null}
            {activeLoading ? <Loader2 className="ml-2 size-3 animate-spin text-fd-muted-foreground" /> : null}
          </div>

          {/* Editor Area */}
          <div inert={lockDocument} className="min-h-0 flex-1 overflow-hidden">
            <div className="h-full overflow-auto p-6 lg:p-8 xl:p-12">
              <div className="min-h-full">
                {workflowError ? (
                  <div
                    className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 shadow-sm"
                    data-testid="studio-workflow-error"
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 rounded-full bg-red-100 p-2 text-red-700">
                        <X className="size-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold">
                              {workflowErrorDiagnostic?.title ?? 'Workflow failed'}
                            </p>
                            {workflowResolvedLabel ? (
                              <p className="mt-1 text-xs font-medium uppercase tracking-[0.2em] text-red-900/60">
                                Last attempt {workflowResolvedLabel}
                              </p>
                            ) : null}
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-7 shrink-0 text-red-900/60 hover:bg-red-100 hover:text-red-900"
                            onClick={() => clearWorkflowResult(undefined, { clearHistory: true })}
                            data-testid="studio-dismiss-workflow-result-button"
                          >
                            <X className="size-4" />
                          </Button>
                        </div>
                        <p className="mt-1 text-red-800/90">
                          {workflowErrorDiagnostic?.detail ?? workflowError}
                        </p>
                        {workflowErrorDiagnostic?.remediation ? (
                          <p className="mt-2 text-xs font-medium text-red-900/80">
                            Suggested next step: {workflowErrorDiagnostic.remediation}
                          </p>
                        ) : null}
                        {workflowErrorDiagnostic?.raw &&
                        workflowErrorDiagnostic.raw !== workflowErrorDiagnostic.detail ? (
                          <p className="mt-2 break-all font-mono text-[11px] text-red-900/70">
                            {workflowErrorDiagnostic.raw}
                          </p>
                        ) : null}
                        {workflowHistoryEntries.length ? (
                          <div className="mt-4 border-t border-red-200/70 pt-3" data-testid="studio-workflow-history">
                            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-red-900/60">
                              Recent workflow activity
                            </p>
                            <div className="mt-2 space-y-2">
                              {workflowHistoryEntries.map((entry) => (
                                <div
                                  key={entry.id}
                                  className="flex items-center justify-between gap-3 rounded-lg border border-red-200/70 bg-white/40 px-3 py-2"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate text-xs font-medium text-red-900">
                                      {formatWorkflowResultSummary(entry)}
                                    </p>
                                    <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-red-900/55">
                                      {formatWorkflowActionLabel(entry.action)} {formatWorkflowResolvedAt(entry.resolvedAt) ?? entry.resolvedAt}
                                    </p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : null}
                {workflowBusy && workflowStageHint ? (
                  <div
                    className="mb-4 rounded-xl border border-fd-border bg-fd-card px-4 py-3 shadow-sm"
                    data-testid="studio-workflow-progress"
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 rounded-full bg-fd-muted p-2 text-fd-foreground">
                        <Loader2 className="size-4 animate-spin" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                          <p className="text-sm font-semibold text-fd-foreground">
                            {workflowBusyLabel} in progress
                          </p>
                          {workflowElapsedLabel ? (
                            <span className="text-xs font-medium uppercase tracking-[0.2em] text-fd-muted-foreground">
                              {workflowElapsedLabel}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-sm text-fd-muted-foreground">
                          {workflowStageHint.detail}
                        </p>
                        {showWorkflowStageHint ? (
                          <p className="mt-2 text-xs font-medium text-fd-foreground/80">
                            Current step: {workflowStageHint.title}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : null}
                {saveError ? (
                  <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                    {saveError}
                    {dirty && active && !saving ? (
                      <Button type="button" variant="secondary" size="sm" className="ml-2" onClick={() => void onSave(active)}>
                        Retry save
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {navSaveError ? (
                  <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                    {navSaveError}
                    {navDirty && load.nav && !savingNav ? (
                      <Button type="button" variant="secondary" size="sm" className="ml-2" onClick={() => {
                        setNavDraft(load.nav);
                        setNavDirty(false);
                        setNavDirtyTick(tick => tick + 1);
                        setNavSaveError(null);
                      }}>
                        Discard unsaved navigation
                      </Button>
                    ) : null}
                  </div>
                ) : null}
                {workflowSuccess ? (
                  <div
                    className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950 shadow-sm"
                    data-testid="studio-workflow-message"
                  >
                    <div className="flex items-start gap-3">
                      <div className="mt-0.5 rounded-full bg-emerald-100 p-2 text-emerald-700">
                        {workflowSuccess.type === 'build' ? <Box className="size-4" /> : <Eye className="size-4" />}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold">
                              {workflowSuccess.type === 'build' ? 'Build completed' : 'Preview ready'}
                            </p>
                            {workflowResolvedLabel ? (
                              <p className="mt-1 text-xs font-medium uppercase tracking-[0.2em] text-emerald-950/60">
                                Completed {workflowResolvedLabel}
                              </p>
                            ) : null}
                          </div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-7 shrink-0 text-emerald-950/60 hover:bg-emerald-100 hover:text-emerald-950"
                            onClick={() => clearWorkflowResult(undefined, { clearHistory: true })}
                            data-testid="studio-dismiss-workflow-result-button"
                          >
                            <X className="size-4" />
                          </Button>
                        </div>
                        <p className="mt-1 break-all text-emerald-900/90">{workflowSuccess.message}</p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {workflowSuccess.type === 'build' ? (
                            <>
                              <Button
                                type="button"
                                variant="secondary"
                                size="sm"
                                onClick={() => void triggerWorkflowAction('preview')}
                                data-testid="studio-workflow-run-preview-button"
                              >
                                <ArrowUpRight className="size-4" />
                                Run Preview
                              </Button>
                              {canOpenLocalPath ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => void handleOpenWorkflowArtifactRoot()}
                                  data-testid="studio-workflow-open-artifacts-button"
                                >
                                  <FolderOpen className="size-4" />
                                  Open Artifacts
                                </Button>
                              ) : null}
                            </>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              asChild
                              data-testid="studio-workflow-open-preview-button"
                            >
                              <a href={workflowSuccess.previewUrl} target="_blank" rel="noopener noreferrer">
                                <ArrowUpRight className="size-4" />
                                Open Preview
                              </a>
                            </Button>
                          )}
                        </div>
                        {workflowHistoryEntries.length ? (
                          <div className="mt-4 border-t border-emerald-200/70 pt-3" data-testid="studio-workflow-history">
                            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-emerald-950/60">
                              Recent workflow activity
                            </p>
                            <div className="mt-2 space-y-2">
                              {workflowHistoryEntries.map((entry) => (
                                <div
                                  key={entry.id}
                                  className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200/70 bg-white/40 px-3 py-2"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate text-xs font-medium text-emerald-950">
                                      {formatWorkflowResultSummary(entry)}
                                    </p>
                                    <p className="mt-1 text-[11px] uppercase tracking-[0.18em] text-emerald-950/55">
                                      {formatWorkflowActionLabel(entry.action)} {formatWorkflowResolvedAt(entry.resolvedAt) ?? entry.resolvedAt}
                                    </p>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : workflowMessage ? (
                  <div
                    className="mb-4 rounded-md border border-fd-border bg-fd-card px-3 py-2 text-sm text-fd-muted-foreground"
                    data-testid="studio-workflow-message"
                  >
                    {workflowMessage}
                  </div>
                ) : null}
                {reviewQueue.length ? (
                  <div className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    {reviewQueue.length} external page{reviewQueue.length > 1 ? 's' : ''} still need review before publication in this language.
                  </div>
                ) : null}
                {active ? (
                  <EditorHost
                    key={active.id}
                    id={active.id}
                    value={active.content}
                    onChange={(nextContent) => {
                      setActive((p) => {
                        const next = applyPagePatch(
                          p,
                          {
                            content: nextContent,
                            render: renderPageContent(nextContent),
                            updatedAt: new Date().toISOString(),
                          },
                          true,
                        );
                        return next;
                      });
                      setDirty(true);
                      setDirtyTick((tick) => tick + 1);
                    }}
                  />
                ) : (
                  <LibrarySurface
                    pages={filteredPages}
                    projectName={projectState?.name}
                    onSelectPage={(id) => {
                      void changeActivePage(id);
                      setRightSidebarMode(null);
                    }}
                    onCreatePage={() => onCreate('page')}
                  />
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Right Column: Contextual Settings */}
        {rightSidebarMode ? (
          <aside inert={deleting || (lockDocument && rightSidebarMode === 'page')} className="flex min-h-0 w-80 shrink-0 flex-col border-l border-fd-border bg-fd-card" data-testid="studio-settings-sidebar">
            <div className="flex h-10 items-center justify-between border-b border-fd-border px-4 shrink-0">
              <div className="text-xs font-semibold tracking-wider text-fd-muted-foreground">
                {rightSidebarMode === 'project' ? 'PROJECT SETTINGS' : 'PAGE SETTINGS'}
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8"
                onClick={closeRightSidebar}
                title="Close Settings"
                data-testid="studio-close-settings-sidebar"
              >
                <X className="size-4" />
              </Button>
            </div>
            <LocalStudioSettings
              mode={rightSidebarMode}
              page={active}
              project={projectState}
              navGroupOptions={topLevelNavGroups}
              onDeletePage={() => { if (active) void onDeletePageById(active.id); }}
              onSetReviewApproval={(approved) => {
                setActive((current) => {
                  if (!current?.review?.required) {
                    return current;
                  }

                  return {
                    ...current,
                    review: {
                      ...current.review,
                      approvedAt: approved ? new Date().toISOString() : undefined,
                    },
                    updatedAt: new Date().toISOString(),
                  };
                });
                setDirty(true);
                setDirtyTick((tick) => tick + 1);
              }}
              onProjectChange={changeProjectSettings}
              projectSaveError={projectSaveError}
              onUndoTopNavigation={undoTopNavigation}
              onChange={(patch) => {
                setActive((current) =>
                  applyPagePatch(
                    current,
                    {
                      ...patch,
                      updatedAt: new Date().toISOString(),
                    },
                    shouldInvalidateReviewApproval(patch),
                  ),
                );
                setDirty(true);
                setDirtyTick((tick) => tick + 1);
              }}
            />
          </aside>
        ) : null}
        {agentPanelVisible ? (
          <aside
            className="flex min-h-0 w-80 shrink-0 flex-col border-l border-fd-border bg-fd-card"
            data-testid="studio-agent-panel"
            aria-label="Agent panel"
          >
            <div className="flex h-12 shrink-0 items-center border-b border-fd-border px-4 text-sm font-semibold">
              Agent
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-4 text-sm text-fd-muted-foreground">
              The built-in Agent panel becomes available with the Agent subsystem (Epic 11). Toggle this panel with ⌘.
            </div>
          </aside>
        ) : null}
      </main>

      <NavigationItemDialog
        open={sidebarCreateDialog !== null}
        config={sidebarCreateDialogConfig}
        onOpenChange={(next) => {
          if (!next) {
            setSidebarCreateDialog(null);
          }
        }}
        onSubmit={handleSidebarCreateSubmit}
      />

      {/* Footer Status Bar */}
      <footer className="sticky bottom-0 z-20 flex h-8 shrink-0 items-center justify-between border-t border-fd-border bg-fd-card/95 px-4 text-[10px] font-medium text-fd-muted-foreground shadow-[0_-12px_28px_rgba(15,23,42,0.08)] backdrop-blur supports-[backdrop-filter]:bg-fd-card/90">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-1" data-testid="studio-connection-status">
            {isConnected ? (
              <>
                <Circle className="size-2 fill-green-500 text-green-500" />
                Connected
              </>
            ) : (
              <>
                <WifiOff className="size-3" />
                Disconnected
              </>
            )}
          </div>
          <div className="flex items-center gap-1" data-testid="studio-save-status" title={navSaveError ?? projectSaveError ?? saveError ?? undefined}>
            <Save className="size-3" />
            {workflowBusy
              ? `${workflowBusyLabel} in progress${workflowElapsedLabel ? ` (${workflowElapsedLabel})` : ''}`
              : workflowError
                ? (workflowErrorDiagnostic?.title ?? 'Workflow failed')
                : navSaveError
                  ? 'Navigation save failed'
                  : savingNav
                    ? 'Saving navigation...'
                    : projectSaveStatus ?? lastSavedTime}
          </div>
        </div>
        <div className="flex items-center gap-4">
          {(validation.errors.length > 0 || validation.warnings.length > 0) ? (
            <button
              type="button"
              className="flex items-center gap-1 rounded px-1 hover:text-fd-foreground"
              onClick={toggleProjectSettings}
              data-testid="studio-validation-badge"
            >
              <AlertTriangle className={`size-3 ${validation.errors.length > 0 ? 'text-red-500' : 'text-amber-500'}`} />
              {validation.errors.length + validation.warnings.length} {validation.errors.length + validation.warnings.length === 1 ? 'Issue' : 'Issues'}
            </button>
          ) : null}
          <div className="flex items-center gap-1">UTF-8</div>
          <div className="flex items-center gap-1">JSON + DocContentV1</div>
          <RuntimeModeIndicator mode={bootModeToRuntimeMode(bootContext.mode)} />
        </div>
      </footer>

      {settingsScreenOpen ? (
        <SettingsScreen
          general={
            <LocalStudioSettings
              mode="project"
              page={null}
              project={projectState}
              navGroupOptions={topLevelNavGroups}
              onDeletePage={() => {}}
              onSetReviewApproval={() => {}}
              onChange={() => {}}
              onProjectChange={changeProjectSettings}
              projectSaveError={projectSaveError}
              onUndoTopNavigation={undoTopNavigation}
            />
          }
          runtimeMode={bootContext.mode}
          projectName={projectState?.name}
          projectPath={projectState?.projectRoot ?? selectedProject?.path}
          onClose={() => setSettingsScreenOpen(false)}
        />
      ) : null}

      {paletteOpen ? (
      <CommandPalette
        onClose={() => setPaletteOpen(false)}
        pages={filteredPages}
        onSelectPage={(id) => {
          void changeActivePage(id);
          setRightSidebarMode(null);
        }}
        onBuild={() => setBuildViewOpen(true)}
        onAuditLog={() => setAuditViewOpen(true)}
      />
      ) : null}

      {auditViewOpen ? (
        <AuditLogView
          onClose={() => setAuditViewOpen(false)}
          buildUrl={(params) =>
            createLocalApiUrl('audit', {
              projectId,
              customPath: selectedProject?.path,
              ...params,
            })
          }
        />
      ) : null}

      {buildViewOpen ? (
        <BuildPublishView
          onClose={() => setBuildViewOpen(false)}
          onRunBuild={() => void runBuild()}
          building={workflowBusy === 'build'}
          busyLabel={workflowBusyLabel}
          elapsedLabel={workflowElapsedLabel}
          success={workflowSuccess?.type === 'build' ? { artifactRoot: workflowSuccess.artifactRoot ?? '', message: workflowSuccess.message } : null}
          error={workflowError}
          errorTitle={workflowErrorDiagnostic?.title}
          errorRemediation={workflowErrorDiagnostic?.remediation}
          themeId={projectState?.themeId}
        />
      ) : null}
    </div>
  );

  // Story 13.2 AC4: in desktop runtime mode the shell renders inside MacWindow
  // chrome (full-bleed runtime variant); in web mode it renders bare.
  if (isDesktopRuntime) {
    return (
      <MacWindow
        fill
        fileChip
        title={projectState?.name || selectedProject?.name || 'Anydocs Studio'}
        onToggleSidebar={() => setLeftSidebarOpen((open) => !open)}
        onToggleAgent={() => setAgentPanelVisible((visible) => !visible)}
      >
        {shellInner}
      </MacWindow>
    );
  }

  return <div className="h-dvh">{shellInner}</div>;
}
