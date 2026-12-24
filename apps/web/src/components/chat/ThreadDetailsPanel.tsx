import type {
  EditorId,
  EnvironmentId,
  ProjectId,
  ProjectScript,
  ResolvedKeybindingsConfig,
  ThreadId,
} from "@t3tools/contracts";

import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";

import type { ComposerThreadTarget, DraftId } from "../../composerDraftStore";
import { useT3ProjectFileState } from "../../hooks/useT3ProjectFileScripts";
import { type EnvMode, type EnvironmentOption } from "../BranchToolbar.logic";
import { BranchToolbar } from "../BranchToolbar";
import GitActionsControl from "../GitActionsControl";
import ProjectScriptsControl, { type ProjectScriptActionResult } from "../ProjectScriptsControl";
import { type ComponentProps, type ReactNode } from "react";
import type { ThreadDetailsCard } from "./ThreadDetailsCard";
import { OpenInPicker } from "./OpenInPicker";
import { ThreadDetailsMachineLoad } from "./ThreadDetailsMachineLoad";
import { ThreadAutomationsPanel } from "./ThreadAutomationsPanel";
import { ThreadRelationshipsPanel } from "./ThreadRelationshipsControl";
import { ThreadRepositorySections } from "./ThreadRepositorySections";
import { ThreadServersPanel } from "./ThreadServersPanel";
import {
  ThreadDetailsContext,
  ThreadDetailsUsage,
  type ThreadDetailsUsageInput,
} from "./ThreadDetailsUsage";
import { ThreadDetailsTasks } from "./ThreadDetailsTasks";
import type { TaskListPlan } from "../../session-logic";
import { resolveThreadDetailsVisibility, type ThreadDetailsItemId } from "./threadDetailsItems";
import { ThreadDetailsRail } from "./ThreadDetailsRail";
import { useClientSettings } from "../../hooks/useSettings";
import { useProject, useServerConfigs } from "../../state/entities";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { ThreadDetailsThreadIssueRows } from "./ThreadDetailsIssueRows";
import { ThreadDetailsThreadPrRows } from "./ThreadDetailsPrRows";

interface ThreadDetailsPanelProps extends Pick<
  ComponentProps<typeof ThreadDetailsCard>,
  "anchor" | "handle"
> {
  forceNewWorktree?: boolean;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projectId: ProjectId;
  worktreePath: string | null;
  isServerThread: boolean;
  draftId?: DraftId;
  composerDraftTarget: ComposerThreadTarget;
  activeProjectName: string | undefined;
  activeProjectScripts: ReadonlyArray<ProjectScript> | undefined;
  preferredScriptId: string | null;
  keybindings: ResolvedKeybindingsConfig;
  availableEditors: ReadonlyArray<EditorId>;
  showOpenInPicker: boolean;
  openInShortcutEnabled: boolean;
  gitCwd: string | null;
  workspaceMutationId: string | null;
  isGitRepo: boolean;
  /** False when no worktree can come from this folder, so it offers no workspace modes. */
  offersWorkspaceModes: boolean;
  envLocked: boolean;
  availableEnvironments: readonly EnvironmentOption[];
  autoEnvironmentLabel?: string | undefined;
  onAutoEnvironment?: (() => void) | undefined;
  onEnvironmentChange?: (environmentId: EnvironmentId) => void;
  onEnvModeChange: (mode: EnvMode) => void;
  envMode: EnvMode;
  activeThreadBranchOverride?: string | null;
  onActiveThreadBranchOverrideChange?: (branch: string | null) => void;
  startFromOrigin: boolean;
  onStartFromOriginChange: (startFromOrigin: boolean) => void;
  onCheckoutPullRequestRequest?: (reference: string) => void;
  onComposerFocusRequest: () => void;
  onOpenChanges?: () => void;
  onRunProjectScript: (script: ProjectScript) => void;
  onAddProjectScript: ComponentProps<typeof ProjectScriptsControl>["onAddScript"];
  onUpdateProjectScript: ComponentProps<typeof ProjectScriptsControl>["onUpdateScript"];
  onDeleteProjectScript: (scriptId: string) => Promise<ProjectScriptActionResult>;
  onCompactContext?: () => void;
  compactUnavailableReason?: string | null;
  usage: ThreadDetailsUsageInput;
  taskList: TaskListPlan | null;
}

export function ThreadDetailsPanel(props: ThreadDetailsPanelProps) {
  const visible = useClientSettings(resolveThreadDetailsVisibility);
  const t3File = useT3ProjectFileState(
    props.environmentId,
    props.activeProjectScripts && visible.scripts ? props.gitCwd : null,
  );
  const activeThreadRef = { environmentId: props.environmentId, threadId: props.threadId };
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  const serverConfig = useServerConfigs().get(props.environmentId);
  const tracksFolders = (project?.trackedFolders?.length ?? 0) > 0;
  // A worktree thread reaches tracked repositories only through its own task folder.
  const taskFolderQuery = useEnvironmentQuery(
    // Asked whatever the project tracks now: a thread keeps its task folder when that changes.
    props.isServerThread && props.worktreePath !== null
      ? filesystemEnvironment.taskFolder({
          environmentId: props.environmentId,
          input: { worktreePath: props.worktreePath },
        })
      : null,
  );
  const taskFolder = taskFolderQuery.data?.taskFolder ?? null;
  // A task folder's plain project directory can sit inside someone else's repository.
  const folderIsRepo = props.isGitRepo && taskFolder?.projectIsWorktree !== false;
  // A No project thread's folder sits inside the shared scratch root, so it must never get git.
  // Until the config and project load, a No project thread looks like any other folder.
  const offersGit =
    props.gitCwd !== null &&
    serverConfig !== undefined &&
    project !== null &&
    !isScratchProject(project, serverConfig.scratchWorkspaceRoot);
  const branchToolbarProps = {
    showGitControls: folderIsRepo,
    environmentId: props.environmentId,
    threadId: props.threadId,
    projectId: props.projectId,
    worktreePath: props.worktreePath,
    isServerThread: props.isServerThread,
    ...(props.draftId ? { draftId: props.draftId } : {}),
    onEnvModeChange: props.onEnvModeChange,
    startFromOrigin: props.startFromOrigin,
    onStartFromOriginChange: props.onStartFromOriginChange,
    envMode: props.envMode,
    ...(props.activeThreadBranchOverride !== undefined
      ? { activeThreadBranchOverride: props.activeThreadBranchOverride }
      : {}),
    ...(props.onActiveThreadBranchOverrideChange
      ? { onActiveThreadBranchOverrideChange: props.onActiveThreadBranchOverrideChange }
      : {}),
    envLocked: props.envLocked,
    forceNewWorktree: props.forceNewWorktree ?? false,
    onComposerFocusRequest: props.onComposerFocusRequest,
    ...(props.onCheckoutPullRequestRequest
      ? { onCheckoutPullRequestRequest: props.onCheckoutPullRequestRequest }
      : {}),
  };

  // Local change: the card is gone. Each item ticked in "Show in thread details" gets its own icon
  // in the sidebar rail, and this builds what that icon's popup shows. Null: nothing to show here.
  const runContextProps = {
    layout: "panel",
    availableEnvironments: props.availableEnvironments,
    ...(props.onEnvironmentChange ? { onEnvironmentChange: props.onEnvironmentChange } : {}),
    autoEnvironmentLabel: props.autoEnvironmentLabel,
    onAutoEnvironment: props.onAutoEnvironment,
    ...branchToolbarProps,
    // Workspace modes follow the composer's rule, not this folder's own status.
    showGitControls: props.offersWorkspaceModes,
  } satisfies ComponentProps<typeof BranchToolbar>;
  const editorProps = {
    keybindings: props.keybindings,
    environmentId: props.environmentId,
    availableEditors: props.availableEditors,
    openInCwd: props.gitCwd,
    enableShortcut: props.openInShortcutEnabled,
  };
  const offersGitActions =
    offersGit &&
    props.activeProjectName !== undefined &&
    (folderIsRepo || (!tracksFolders && taskFolder === null));
  const gitControl = (part: "actions" | "changes") =>
    offersGitActions && props.gitCwd && (part === "actions" || folderIsRepo) ? (
      <GitActionsControl
        besideBranch={false}
        compact={false}
        showActions={part === "actions"}
        showChanges={part === "changes"}
        gitCwd={props.gitCwd}
        name={props.activeProjectName ?? ""}
        workspaceMutationId={props.workspaceMutationId}
        activeThreadRef={activeThreadRef}
        {...(props.draftId ? { draftId: props.draftId } : {})}
        {...(props.onOpenChanges ? { onOpenChanges: props.onOpenChanges } : {})}
      />
    ) : null;
  const relationships = (part: "lineage" | "sideChats") =>
    props.draftId ? null : (
      <ThreadRelationshipsPanel
        environmentId={props.environmentId}
        threadId={props.threadId}
        showLineage={part === "lineage"}
        showSideChats={part === "sideChats"}
      />
    );
  const items: Record<ThreadDetailsItemId, ReactNode> = {
    environment: (
      <BranchToolbar {...runContextProps} panelSection="machine" badgeWorkspaceMode={false} />
    ),
    workspace: <BranchToolbar {...runContextProps} panelSection="workspace" machineRowHidden />,
    openIn: props.showOpenInPicker ? <OpenInPicker {...editorProps} displayMode="panel" /> : null,
    scripts: props.activeProjectScripts ? (
      <ProjectScriptsControl
        environmentId={props.environmentId}
        displayMode="panel"
        scripts={props.activeProjectScripts}
        fileScripts={t3File.scripts}
        onActionsMenuOpen={t3File.refresh}
        preferredScriptId={props.preferredScriptId}
        onRunScript={props.onRunProjectScript}
        onAddScript={props.onAddProjectScript}
        onUpdateScript={props.onUpdateProjectScript}
        onDeleteScript={props.onDeleteProjectScript}
      />
    ) : null,
    branch:
      offersGit && folderIsRepo ? (
        <BranchToolbar layout="panel" panelSection="branch" {...branchToolbarProps} />
      ) : (
        <>
          <ThreadDetailsThreadPrRows
            threadRef={activeThreadRef}
            project={project}
            composerTarget={props.composerDraftTarget}
          />
          <ThreadDetailsThreadIssueRows threadRef={activeThreadRef} />
        </>
      ),
    gitActions: gitControl("actions"),
    changes: gitControl("changes"),
    repositories: offersGit ? (
      <ThreadRepositorySections
        environmentId={props.environmentId}
        threadId={props.threadId}
        projectId={props.projectId}
        isServerThread={props.isServerThread}
        threadCwd={props.gitCwd}
        taskFolder={taskFolder}
        reachesTracked={props.worktreePath === null ? tracksFolders : taskFolder !== null}
        onTaskFolderChange={taskFolderQuery.refresh}
        explainsEmpty={!folderIsRepo}
        showActions={visible.gitActions}
      />
    ) : null,
    servers: props.draftId ? null : (
      <ThreadServersPanel environmentId={props.environmentId} threadId={props.threadId} />
    ),
    automations: props.draftId ? null : (
      <ThreadAutomationsPanel environmentId={props.environmentId} threadId={props.threadId} />
    ),
    lineage: relationships("lineage"),
    sideChats: relationships("sideChats"),
    tasks: props.taskList ? <ThreadDetailsTasks plan={props.taskList} compact={false} /> : null,
    usage: <ThreadDetailsUsage {...props.usage} environmentId={props.environmentId} />,
    context: (
      <ThreadDetailsContext
        usage={props.usage.contextWindow}
        onCompact={props.onCompactContext}
        compactUnavailableReason={props.compactUnavailableReason}
      />
    ),
    machineLoad: <ThreadDetailsMachineLoad environmentId={props.environmentId} />,
  };

  return <ThreadDetailsRail visible={visible} items={items} />;
}
