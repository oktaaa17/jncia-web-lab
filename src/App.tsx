import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { LabPanel } from './components/LabPanel.tsx';
import { LeftRail } from './components/LeftRail.tsx';
import { TopBar } from './components/TopBar.tsx';
import {
  CANVAS_NODE_HEIGHT,
  CANVAS_NODE_WIDTH,
  TopologyCanvas,
} from './components/TopologyCanvas.tsx';
import { computeFitViewport } from './engine/linkGeometry.ts';
import type { GradeReport, LabPreset, LinkEndpoint, Position } from './engine/types.ts';
import { gradeLab, verifyLabPopulated } from './labs/grader.ts';
import { getPresetById } from './labs/presets.ts';
import { LabStoreCore } from './store/labStoreCore.ts';
import { preloadCliModule } from './store/cliLoader.ts';
import { buildExportFilename } from './store/persistence.ts';
import { getFolderBreadcrumb, WorkspaceLibrary } from './store/workspaceLibrary.ts';

const LazyLabFileManagerModal = lazy(() => import('./components/LabFileManagerModal.tsx'));
const LazyCliReferenceModal = lazy(() => import('./components/CliReferenceModal.tsx'));
const LazyNodeInspector = lazy(() => import('./components/NodeInspector.tsx'));
const LazyConnectLinkModal = lazy(() => import('./components/ConnectLinkModal.tsx'));
const LazyQuickPingBar = lazy(() => import('./components/QuickPingBar.tsx'));
const LazyTerminalDock = lazy(() => import('./components/TerminalDock.tsx'));

const defaultStore = new LabStoreCore();
const defaultLibrary = new WorkspaceLibrary({ seedDocument: defaultStore.getSnapshot().document });

function triggerJsonDownload(filename: string, json: string): void {
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

interface AppNotice {
  readonly type: 'success' | 'info' | 'warning' | 'error';
  readonly text: string;
  readonly action?: {
    readonly label: string;
    readonly onClick: () => void;
  };
}

export function App({
  store = defaultStore,
  library,
}: {
  readonly store?: LabStoreCore;
  readonly library?: WorkspaceLibrary;
}) {
  const activeLibrary = useMemo(
    () =>
      library ??
      (store === defaultStore
        ? defaultLibrary
        : new WorkspaceLibrary({ seedDocument: store.getSnapshot().document })),
    [store, library],
  );

  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const workspaceIndex = useSyncExternalStore(
    activeLibrary.subscribe,
    activeLibrary.getIndex,
    activeLibrary.getIndex,
  );

  const [wireMode, setWireMode] = useState(false);
  const [wireSourceNodeId, setWireSourceNodeId] = useState<string | null>(null);
  const [connectPair, setConnectPair] = useState<{
    readonly sourceNodeId: string;
    readonly targetNodeId: string;
  } | null>(null);
  const [labDrawerOpen, setLabDrawerOpen] = useState(
    () => snapshot.document.nodes.length === 0 || Boolean(snapshot.document.activeLabId),
  );
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [quickPingOpen, setQuickPingOpen] = useState(false);
  const [fileManagerOpen, setFileManagerOpen] = useState(false);
  const [cliRefOpen, setCliRefOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Position>({ x: 0, y: 0 });
  const [notice, setNotice] = useState<AppNotice | null>(null);

  // Preload lazy chunk-junos-cli on browser idle & flush any debounced candidate edits on page exit
  useEffect(() => {
    preloadCliModule();
    const handlePageExit = () => store.flushPendingPersistence();
    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);
    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
    };
  }, [store]);

  // Sync edits on the active canvas document back to its tracked WorkspaceLibrary file (O(1) write)
  useEffect(() => {
    const activeFileId = activeLibrary.getIndex().activeFileId;
    if (activeFileId && snapshot.document.id === activeFileId) {
      activeLibrary.syncActiveDocument(snapshot.document);
    }
  }, [activeLibrary, snapshot.document]);

  const canvasSizeRef = useRef<{ width: number; height: number }>({ width: 920, height: 640 });
  const nodesRef = useRef(snapshot.document.nodes);
  const zoomRef = useRef(zoom);
  const panRef = useRef(pan);

  useEffect(() => {
    nodesRef.current = snapshot.document.nodes;
    zoomRef.current = zoom;
    panRef.current = pan;
  }, [snapshot.document.nodes, zoom, pan]);

  const activePreset = snapshot.document.activeLabId
    ? getPresetById(snapshot.document.activeLabId)
    : undefined;

  const populationStatus = useMemo(
    () =>
      activePreset
        ? verifyLabPopulated(activePreset, snapshot.document, snapshot.evaluation)
        : null,
    [activePreset, snapshot.document, snapshot.evaluation],
  );

  // Live reactive lab progress — updates automatically on every candidate edit, commit, link, or host change
  const gradeReport: GradeReport | null = useMemo(
    () =>
      activePreset
        ? gradeLab(activePreset, snapshot.document, snapshot.evaluation)
        : null,
    [activePreset, snapshot.document, snapshot.evaluation],
  );

  const prevPassedKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!activePreset || !gradeReport) {
      prevPassedKeyRef.current = null;
      return;
    }
    const key = `${activePreset.id}:${gradeReport.passed ? 'pass' : 'fail'}`;
    if (gradeReport.passed && prevPassedKeyRef.current === `${activePreset.id}:fail`) {
      setNotice({
        type: 'success',
        text: `Completed ${activePreset.title} — All ${gradeReport.score}/${gradeReport.total} checks passed!`,
      });
    }
    prevPassedKeyRef.current = key;
  }, [activePreset, gradeReport]);

  useEffect(() => {
    if (!notice || notice.type === 'error' || notice.type === 'warning') return;
    const timer = setTimeout(() => {
      setNotice(null);
    }, 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (cliRefOpen) {
          setCliRefOpen(false);
        } else if (connectPair) {
          setConnectPair(null);
        } else if (wireMode || wireSourceNodeId) {
          setWireMode(false);
          setWireSourceNodeId(null);
        } else if (quickPingOpen) {
          setQuickPingOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [wireMode, wireSourceNodeId, connectPair, quickPingOpen, cliRefOpen]);

  const fitNodesToCanvas = useCallback((positions: readonly Position[]) => {
    const { width, height } = canvasSizeRef.current;
    const fitted = computeFitViewport(
      positions,
      width,
      height,
      CANVAS_NODE_WIDTH,
      CANVAS_NODE_HEIGHT,
      32,
    );
    setZoom(fitted.zoom);
    setPan(fitted.pan);
  }, []);

  // Auto-refit if resizing canvas (e.g. opening TerminalDock or side drawer) clips any device node
  const handleViewportResize = useCallback(
    (size: { readonly width: number; readonly height: number }) => {
      const prev = canvasSizeRef.current;
      canvasSizeRef.current = { width: size.width, height: size.height };
      if (prev.width === size.width && prev.height === size.height) return;

      const curNodes = nodesRef.current;
      if (curNodes.length === 0) return;

      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const anyClipped = curNodes.some((n) => {
        const left = n.position.x * curZoom + curPan.x;
        const top = n.position.y * curZoom + curPan.y;
        const right = left + CANVAS_NODE_WIDTH * curZoom;
        const bottom = top + CANVAS_NODE_HEIGHT * curZoom;
        return left < 8 || top < 8 || right > size.width - 8 || bottom > size.height - 8;
      });

      if (anyClipped) {
        const fitted = computeFitViewport(
          curNodes.map((n) => n.position),
          size.width,
          size.height,
          CANVAS_NODE_WIDTH,
          CANVAS_NODE_HEIGHT,
          28,
        );
        setZoom(fitted.zoom);
        setPan(fitted.pan);
      }
    },
    [],
  );

  const handleToggleWireMode = useCallback(() => {
    setWireMode((prev) => {
      if (prev) setWireSourceNodeId(null);
      return !prev;
    });
  }, []);

  const handleToggleLabDrawer = useCallback(() => {
    setLabDrawerOpen((open) => !open);
  }, []);

  const handleToggleInspector = useCallback(() => {
    setInspectorOpen((open) => !open);
  }, []);

  const handleToggleQuickPing = useCallback(() => {
    setQuickPingOpen((open) => !open);
  }, []);

  const handleOpenFileManager = useCallback(() => {
    setFileManagerOpen((open) => !open);
  }, []);

  const handleCloseFileManager = useCallback(() => {
    setFileManagerOpen(false);
  }, []);

  const handleToggleCliReference = useCallback(() => {
    setCliRefOpen((open) => !open);
  }, []);

  const handleCloseCliReference = useCallback(() => {
    setCliRefOpen(false);
  }, []);

  const handleRenameLab = useCallback(
    (nextName: string) => {
      const trimmed = nextName.trim();
      if (!trimmed) return;
      store.renameLab(trimmed);
      const activeFileId = activeLibrary.getIndex().activeFileId;
      if (activeFileId && store.getSnapshot().document.id === activeFileId) {
        activeLibrary.renameLabFile(activeFileId, trimmed);
      }
      setNotice({
        type: 'info',
        text: `Renamed lab to "${trimmed}" (exports as ${buildExportFilename(trimmed)})`,
      });
    },
    [store, activeLibrary],
  );

  const handleRequestConnect = useCallback((sourceNodeId: string, targetNodeId: string) => {
    if (sourceNodeId === targetNodeId) return;
    setConnectPair({ sourceNodeId, targetNodeId });
    setWireSourceNodeId(null);
  }, []);

  const handleConfirmConnect = useCallback(
    (a: LinkEndpoint, b: LinkEndpoint) => {
      const res = store.addLink(a, b);
      if (!res.ok) {
        setNotice({ type: 'error', text: res.error });
      } else {
        setNotice(null);
      }
      setConnectPair(null);
      setWireSourceNodeId(null);
    },
    [store],
  );

  const handleExportJson = useCallback(() => {
    const doc = store.getSnapshot().document;
    const filename = buildExportFilename(doc.name, '.json');
    triggerJsonDownload(filename, store.exportJson());
    setNotice({ type: 'success', text: `Exported ${filename}` });
  }, [store]);

  const handleImportJsonToFolder = useCallback(
    (content: string, targetFolderId: string | null) => {
      const currentDoc = store.getSnapshot().document;
      const activeFileId = activeLibrary.getIndex().activeFileId;
      if (activeFileId && currentDoc.id === activeFileId) {
        activeLibrary.syncActiveDocument(currentDoc);
      }

      const res = activeLibrary.importJsonSmart(content, targetFolderId);
      if (!res.ok) {
        setNotice({ type: 'error', text: `Import failed: ${res.errors[0] ?? 'invalid JSON'}` });
        return;
      }

      if (res.kind === 'lab') {
        store.loadDocument(res.document);
        fitNodesToCanvas(res.document.nodes.map((n) => n.position));
        setNotice({
          type: 'success',
          text: `Imported "${res.file.name}" (${res.document.nodes.length} devices, ${res.document.links.length} links)`,
        });
      } else {
        if (res.firstOpened) {
          store.loadDocument(res.firstOpened.document);
          fitNodesToCanvas(res.firstOpened.document.nodes.map((n) => n.position));
        }
        setNotice({
          type: 'success',
          text: `Imported workspace bundle (${res.folderCount} folders, ${res.fileCount} labs)`,
        });
      }
    },
    [store, activeLibrary, fitNodesToCanvas],
  );

  const handleImportJsonFile = useCallback(
    (content: string) => {
      const activeFolderId = activeLibrary.getActiveFile()?.folderId ?? null;
      handleImportJsonToFolder(content, activeFolderId);
    },
    [activeLibrary, handleImportJsonToFolder],
  );

  const handleLoadPreset = useCallback(
    (preset: LabPreset) => {
      const currentDoc = store.getSnapshot().document;
      const activeFileId = activeLibrary.getIndex().activeFileId;
      if (activeFileId && currentDoc.id === activeFileId) {
        activeLibrary.syncActiveDocument(currentDoc);
      }
      activeLibrary.setActiveFileId(null);

      store.loadDocument(preset.document);
      const current = store.getSnapshot();
      const pop = verifyLabPopulated(preset, current.document, current.evaluation);
      const baselineReport = gradeLab(preset, current.document, current.evaluation);

      setWireMode(false);
      setWireSourceNodeId(null);
      setConnectPair(null);
      fitNodesToCanvas(current.document.nodes.map((n) => n.position));

      if (pop.ok) {
        const rbLabel = pop.rollbackCount > 0 ? `, ${pop.rollbackCount} rollback` : '';
        setNotice({
          type: 'success',
          text: `${preset.title} populated OK (${pop.nodeCount}/${pop.expectedNodeCount} devices, ${pop.linkCount}/${pop.expectedLinkCount} links${rbLabel}) — Baseline ${baselineReport.score}/${baselineReport.total} checks passing`,
        });
      } else {
        setNotice({
          type: 'error',
          text: `${preset.title} load incomplete: ${pop.issues.join('; ')}`,
        });
      }
    },
    [store, activeLibrary, fitNodesToCanvas],
  );

  // File Manager handlers
  const handleCreateFolder = useCallback(
    (name: string, parentId: string | null) => {
      const created = activeLibrary.createFolder(name, parentId);
      if (created) {
        setNotice({ type: 'success', text: `Created folder "${created.name}"` });
      }
    },
    [activeLibrary],
  );

  const handleRenameFolder = useCallback(
    (folderId: string, nextName: string) => {
      activeLibrary.renameFolder(folderId, nextName);
    },
    [activeLibrary],
  );

  const handleMoveFolder = useCallback(
    (folderId: string, targetParentId: string | null) => {
      if (!activeLibrary.moveFolder(folderId, targetParentId)) {
        setNotice({ type: 'warning', text: 'Cannot move a folder into itself or a subfolder.' });
      }
    },
    [activeLibrary],
  );

  const handleDeleteFolder = useCallback(
    (folderId: string) => {
      const res = activeLibrary.deleteFolder(folderId);
      if (res.activeWasDeleted) {
        const nextActiveId = activeLibrary.getIndex().activeFileId;
        const nextDoc = nextActiveId ? activeLibrary.loadLabDocument(nextActiveId) : null;
        if (nextDoc) {
          store.loadDocument(nextDoc);
          fitNodesToCanvas(nextDoc.nodes.map((n) => n.position));
        } else {
          const fresh = activeLibrary.createLabFile('Untitled JNCIA Lab', null);
          store.loadDocument(fresh.document);
          setZoom(1);
          setPan({ x: 0, y: 0 });
        }
      }
      setNotice({
        type: 'info',
        text: `Deleted folder (${res.removedFileIds.length} lab${res.removedFileIds.length === 1 ? '' : 's'} removed)`,
      });
    },
    [activeLibrary, store, fitNodesToCanvas],
  );

  const handleCreateLab = useCallback(
    (name: string, folderId: string | null) => {
      const currentDoc = store.getSnapshot().document;
      const activeFileId = activeLibrary.getIndex().activeFileId;
      if (activeFileId && currentDoc.id === activeFileId) {
        activeLibrary.syncActiveDocument(currentDoc);
      }
      const created = activeLibrary.createLabFile(name, folderId);
      store.loadDocument(created.document);
      setWireMode(false);
      setWireSourceNodeId(null);
      setConnectPair(null);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      setNotice({ type: 'success', text: `Created lab "${created.file.name}"` });
    },
    [activeLibrary, store],
  );

  const handleSaveCurrentLabToFolder = useCallback(
    (name: string, folderId: string | null) => {
      const currentDoc = store.getSnapshot().document;
      const created = activeLibrary.createLabFile(name, folderId, currentDoc);
      store.loadDocument(created.document);
      setNotice({ type: 'success', text: `Saved "${created.file.name}" to Lab Files` });
    },
    [activeLibrary, store],
  );

  const handleOpenLabFile = useCallback(
    (fileId: string) => {
      const currentDoc = store.getSnapshot().document;
      const activeFileId = activeLibrary.getIndex().activeFileId;
      if (activeFileId && currentDoc.id === activeFileId) {
        activeLibrary.syncActiveDocument(currentDoc);
      }
      const nextDoc = activeLibrary.loadLabDocument(fileId);
      if (!nextDoc) {
        setNotice({ type: 'error', text: 'Could not load lab file from browser storage.' });
        return;
      }
      activeLibrary.setActiveFileId(fileId);
      store.loadDocument(nextDoc);
      setWireMode(false);
      setWireSourceNodeId(null);
      setConnectPair(null);
      fitNodesToCanvas(nextDoc.nodes.map((n) => n.position));
      setNotice({ type: 'info', text: `Opened "${nextDoc.name}"` });
    },
    [activeLibrary, store, fitNodesToCanvas],
  );

  const handleRenameLabFile = useCallback(
    (fileId: string, nextName: string) => {
      const ok = activeLibrary.renameLabFile(fileId, nextName);
      if (ok && store.getSnapshot().document.id === fileId) {
        store.renameLab(nextName);
      }
    },
    [activeLibrary, store],
  );

  const handleMoveLabFile = useCallback(
    (fileId: string, targetFolderId: string | null) => {
      activeLibrary.moveLabFile(fileId, targetFolderId);
    },
    [activeLibrary],
  );

  const handleDuplicateLabFile = useCallback(
    (fileId: string) => {
      const currentDoc = store.getSnapshot().document;
      if (currentDoc.id === fileId) {
        activeLibrary.syncActiveDocument(currentDoc);
      }
      const dup = activeLibrary.duplicateLabFile(fileId);
      if (dup) {
        setNotice({ type: 'success', text: `Duplicated as "${dup.file.name}"` });
      }
    },
    [activeLibrary, store],
  );

  const handleDeleteLabFile = useCallback(
    (fileId: string) => {
      const res = activeLibrary.deleteLabFile(fileId);
      if (!res.deleted) return;
      if (res.activeWasDeleted) {
        const nextActiveId = activeLibrary.getIndex().activeFileId;
        const nextDoc = nextActiveId ? activeLibrary.loadLabDocument(nextActiveId) : null;
        if (nextDoc) {
          store.loadDocument(nextDoc);
          fitNodesToCanvas(nextDoc.nodes.map((n) => n.position));
        } else {
          const fresh = activeLibrary.createLabFile('Untitled JNCIA Lab', null);
          store.loadDocument(fresh.document);
          setZoom(1);
          setPan({ x: 0, y: 0 });
        }
      }
      setNotice({ type: 'info', text: 'Deleted lab file.' });
    },
    [activeLibrary, store, fitNodesToCanvas],
  );

  const handleExportLabFile = useCallback(
    (fileId: string) => {
      const currentDoc = store.getSnapshot().document;
      if (currentDoc.id === fileId) {
        activeLibrary.syncActiveDocument(currentDoc);
      }
      const exported = activeLibrary.exportLabFile(fileId);
      if (!exported) {
        setNotice({ type: 'error', text: 'Unable to export lab file.' });
        return;
      }
      triggerJsonDownload(exported.filename, exported.json);
      setNotice({ type: 'success', text: `Exported ${exported.filename}` });
    },
    [activeLibrary, store],
  );

  const handleExportBundle = useCallback(
    (folderId: string | null) => {
      const currentDoc = store.getSnapshot().document;
      const activeFileId = activeLibrary.getIndex().activeFileId;
      if (activeFileId && currentDoc.id === activeFileId) {
        activeLibrary.syncActiveDocument(currentDoc);
      }
      const exported = activeLibrary.exportBundle(folderId);
      triggerJsonDownload(exported.filename, exported.json);
      setNotice({ type: 'success', text: `Exported backup ${exported.filename}` });
    },
    [activeLibrary, store],
  );

  const handleCheckLab = useCallback(
    (preset: LabPreset) => {
      const current = store.getSnapshot();
      const report = gradeLab(preset, current.document, current.evaluation);
      setNotice({
        type: report.passed ? 'success' : 'info',
        text: report.passed
          ? `${preset.title}: PASS (${report.score}/${report.total} checks verified)`
          : `${preset.title}: ${report.score}/${report.total} checks passing — follow remaining hints in the lab panel`,
      });
    },
    [store],
  );

  const handleResetView = useCallback(() => {
    fitNodesToCanvas(nodesRef.current.map((n) => n.position));
  }, [fitNodesToCanvas]);

  const handleResetWorkspace = useCallback(() => {
    const currentDoc = store.getSnapshot().document;
    const activeFileId = activeLibrary.getIndex().activeFileId;
    if (activeFileId && currentDoc.id === activeFileId) {
      activeLibrary.syncActiveDocument(currentDoc);
    }
    activeLibrary.setActiveFileId(null);
    store.resetWorkspace();
    setWireMode(false);
    setWireSourceNodeId(null);
    setConnectPair(null);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setNotice(null);
  }, [store, activeLibrary]);

  const handleAddNode = useCallback(
    (role: 'router' | 'switch' | 'host') => {
      store.addNode(role);
    },
    [store],
  );

  const handleSelectNode = useCallback((id: string | null) => store.selectNode(id), [store]);
  const handleOpenTerminal = useCallback((id: string) => store.openTerminal(id), [store]);
  const handleInspectNode = useCallback(
    (id: string) => {
      store.selectNode(id);
      setInspectorOpen(true);
    },
    [store],
  );
  const handleMoveNode = useCallback((id: string, pos: Position) => store.moveNode(id, pos), [store]);
  const handleDeleteLink = useCallback((id: string) => store.deleteLink(id), [store]);
  const handleRenameNode = useCallback((id: string, name: string) => store.renameNode(id, name), [store]);
  const handleDeleteNode = useCallback(
    (id: string) => {
      const deleted = store.deleteNode(id);
      if (!deleted) return;
      setWireSourceNodeId((prev) => (prev === id ? null : prev));
      setConnectPair((prev) =>
        prev && (prev.sourceNodeId === id || prev.targetNodeId === id) ? null : prev,
      );
      const linkCount = deleted.links.length;
      const linkSuffix =
        linkCount > 0 ? ` (${linkCount} link${linkCount === 1 ? '' : 's'} removed)` : '';
      setNotice({
        type: 'info',
        text: `Deleted ${deleted.node.name}${linkSuffix}`,
        action: {
          label: 'Undo',
          onClick: () => {
            const restored = store.restoreDeletedNode(deleted);
            if (restored) {
              setNotice({ type: 'success', text: `Restored ${deleted.node.name}` });
            } else {
              setNotice({
                type: 'warning',
                text: `Could not restore ${deleted.node.name} (ID already in use)`,
              });
            }
          },
        },
      });
    },
    [store],
  );
  const handleRunPing = useCallback((fromId: string, ip: string) => store.runQuickPing(fromId, ip), [store]);
  const handleClearTrace = useCallback(() => store.clearLastTrace(), [store]);
  const handleSelectTab = useCallback((id: string) => store.setActiveTerminal(id), [store]);
  const handleCloseTab = useCallback((id: string) => store.closeTerminal(id), [store]);
  const handleGetSession = useCallback((id: string) => store.getSession(id), [store]);
  const handleGetEvaluation = useCallback(() => store.getSnapshot().evaluation, [store]);
  const handleStartConnectFromInspector = useCallback((id: string) => {
    setWireMode(true);
    setWireSourceNodeId(id);
  }, []);

  const selectedNode =
    snapshot.document.nodes.find((n) => n.id === snapshot.selectedNodeId) ?? null;

  const firstNode = snapshot.document.nodes[0];
  const firstDeviceName = firstNode
    ? (snapshot.evaluation.nodes[firstNode.id]?.hostname ?? firstNode.name)
    : undefined;

  const handleOpenFirstDeviceCli = useCallback(() => {
    const first = nodesRef.current[0];
    if (first) store.openTerminal(first.id);
  }, [store]);

  const connectSourceNode = connectPair
    ? snapshot.document.nodes.find((n) => n.id === connectPair.sourceNodeId)
    : undefined;
  const connectTargetNode = connectPair
    ? snapshot.document.nodes.find((n) => n.id === connectPair.targetNodeId)
    : undefined;

  const activeFile = workspaceIndex.activeFileId
    ? workspaceIndex.files.find((f) => f.id === workspaceIndex.activeFileId)
    : undefined;
  const activeFolderTrail = useMemo(
    () => (activeFile ? getFolderBreadcrumb(workspaceIndex.folders, activeFile.folderId) : []),
    [workspaceIndex.folders, activeFile],
  );
  const activeFolderPath =
    activeFolderTrail.length > 0 ? activeFolderTrail.map((f) => f.name).join(' / ') : undefined;
  const currentDocIsTracked =
    Boolean(workspaceIndex.activeFileId) && snapshot.document.id === workspaceIndex.activeFileId;

  return (
    <div className="app-layout">
      <TopBar
        labName={snapshot.document.name}
        {...(activeFolderPath ? { activeFolderPath } : {})}
        nodeCount={snapshot.document.nodes.length}
        linkCount={snapshot.document.links.length}
        zoom={zoom}
        gradeReport={gradeReport}
        labDrawerOpen={labDrawerOpen}
        inspectorOpen={inspectorOpen}
        fileManagerOpen={fileManagerOpen}
        hasSelectedNode={selectedNode !== null}
        onRenameLab={handleRenameLab}
        onOpenFileManager={handleOpenFileManager}
        onToggleLabDrawer={handleToggleLabDrawer}
        onToggleInspector={handleToggleInspector}
        onResetView={handleResetView}
      />

      <div className="workspace-body">
        <LeftRail
          wireMode={wireMode}
          quickPingOpen={quickPingOpen}
          labDrawerOpen={labDrawerOpen}
          inspectorOpen={inspectorOpen}
          fileManagerOpen={fileManagerOpen}
          cliRefOpen={cliRefOpen}
          zoom={zoom}
          onAddNode={handleAddNode}
          onToggleWireMode={handleToggleWireMode}
          onToggleQuickPing={handleToggleQuickPing}
          onOpenFileManager={handleOpenFileManager}
          onOpenCliReference={handleToggleCliReference}
          onToggleLabDrawer={handleToggleLabDrawer}
          onToggleInspector={handleToggleInspector}
          onZoomChange={setZoom}
          onResetView={handleResetView}
          onExportJson={handleExportJson}
          onImportJsonFile={handleImportJsonFile}
          onResetWorkspace={handleResetWorkspace}
        />

        {labDrawerOpen && (
          <LabPanel
            {...(snapshot.document.activeLabId ? { activeLabId: snapshot.document.activeLabId } : {})}
            gradeReport={gradeReport}
            populationStatus={populationStatus}
            {...(firstDeviceName ? { firstDeviceName } : {})}
            {...(firstNode ? { onOpenFirstDeviceCli: handleOpenFirstDeviceCli } : {})}
            onLoadPreset={handleLoadPreset}
            onCheckLab={handleCheckLab}
            onClose={handleToggleLabDrawer}
          />
        )}

        <div className="workspace-main">
          <TopologyCanvas
            nodes={snapshot.document.nodes}
            links={snapshot.document.links}
            evaluation={snapshot.evaluation}
            selectedNodeId={snapshot.selectedNodeId}
            wireMode={wireMode}
            wireSourceNodeId={wireSourceNodeId}
            lastTrace={snapshot.lastTrace}
            zoom={zoom}
            pan={pan}
            onPanChange={setPan}
            onZoomChange={setZoom}
            onSelectNode={handleSelectNode}
            onNodeActivate={handleOpenTerminal}
            onInspectNode={handleInspectNode}
            onDeleteNode={handleDeleteNode}
            onMoveNode={handleMoveNode}
            onSelectWireSource={setWireSourceNodeId}
            onRequestConnect={handleRequestConnect}
            onDeleteLink={handleDeleteLink}
            onViewportResize={handleViewportResize}
            overlay={
              <>
                {quickPingOpen && (
                  <Suspense fallback={null}>
                    <LazyQuickPingBar
                      open={quickPingOpen}
                      nodes={snapshot.document.nodes}
                      evaluation={snapshot.evaluation}
                      selectedNodeId={snapshot.selectedNodeId}
                      lastTrace={snapshot.lastTrace}
                      onRunPing={handleRunPing}
                      onClearTrace={handleClearTrace}
                      onClose={handleToggleQuickPing}
                    />
                  </Suspense>
                )}
                <div className="toast-stack" aria-live="polite">
                  {snapshot.storageWarning && (
                    <div className="toast-card warning" role="alert">
                      <span>{snapshot.storageWarning}</span>
                      <button
                        type="button"
                        className="terminal-tab-close"
                        aria-label="Dismiss storage warning"
                        onClick={() => store.dismissStorageWarning()}
                      >
                        ×
                      </button>
                    </div>
                  )}

                  {notice && (
                    <div
                      className={`toast-card ${notice.type}`}
                      data-testid="app-notice-banner"
                      role={notice.type === 'error' ? 'alert' : 'status'}
                    >
                      <span>{notice.text}</span>
                      <div className="toast-actions">
                        {notice.action && (
                          <button
                            type="button"
                            className="toast-action-btn"
                            data-testid="toast-undo-btn"
                            onClick={notice.action.onClick}
                          >
                            {notice.action.label}
                          </button>
                        )}
                        <button
                          type="button"
                          className="terminal-tab-close"
                          aria-label="Dismiss notification"
                          onClick={() => setNotice(null)}
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <a
                  className="brand-watermark mono"
                  data-testid="brand-watermark"
                  href="https://oktanetflow.vercel.app"
                  target="_blank"
                  rel="noopener noreferrer"
                  title="JNCIA Web Lab — oktanetflow.vercel.app"
                >
                  © oktanetflow.vercel.app
                </a>
              </>
            }
          />

          {snapshot.openTerminalIds.length > 0 && (
            <Suspense fallback={null}>
              <LazyTerminalDock
                openNodeIds={snapshot.openTerminalIds}
                activeNodeId={snapshot.activeTerminalId}
                nodes={snapshot.document.nodes}
                evaluation={snapshot.evaluation}
                getSession={handleGetSession}
                getEvaluation={handleGetEvaluation}
                onSelectTab={handleSelectTab}
                onCloseTab={handleCloseTab}
              />
            </Suspense>
          )}
        </div>

        {inspectorOpen && (
          <Suspense fallback={null}>
            <LazyNodeInspector
              node={selectedNode}
              evaluation={snapshot.evaluation}
              links={snapshot.document.links}
              onOpenTerminal={handleOpenTerminal}
              onStartConnect={handleStartConnectFromInspector}
              onRenameNode={handleRenameNode}
              onDeleteNode={handleDeleteNode}
              onDeleteLink={handleDeleteLink}
              onClose={handleToggleInspector}
            />
          </Suspense>
        )}
      </div>

      {connectSourceNode && connectTargetNode && (
        <Suspense fallback={null}>
          <LazyConnectLinkModal
            sourceNode={connectSourceNode}
            targetNode={connectTargetNode}
            links={snapshot.document.links}
            evaluation={snapshot.evaluation}
            onConfirm={handleConfirmConnect}
            onCancel={() => setConnectPair(null)}
          />
        </Suspense>
      )}

      {fileManagerOpen && (
        <Suspense fallback={null}>
          <LazyLabFileManagerModal
            index={workspaceIndex}
            currentDocName={snapshot.document.name}
            currentDocIsTracked={currentDocIsTracked}
            initialFolderId={activeFile?.folderId ?? null}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onMoveFolder={handleMoveFolder}
            onDeleteFolder={handleDeleteFolder}
            onCreateLab={handleCreateLab}
            onSaveCurrentLabToFolder={handleSaveCurrentLabToFolder}
            onOpenLab={handleOpenLabFile}
            onRenameLabFile={handleRenameLabFile}
            onMoveLabFile={handleMoveLabFile}
            onDuplicateLabFile={handleDuplicateLabFile}
            onDeleteLabFile={handleDeleteLabFile}
            onExportLabFile={handleExportLabFile}
            onExportBundle={handleExportBundle}
            onImportJson={handleImportJsonToFolder}
            onClose={handleCloseFileManager}
          />
        </Suspense>
      )}

      {cliRefOpen && (
        <Suspense fallback={null}>
          <LazyCliReferenceModal
            open={cliRefOpen}
            {...(selectedNode ? { defaultRole: selectedNode.role } : {})}
            onClose={handleCloseCliReference}
          />
        </Suspense>
      )}
    </div>
  );
}
