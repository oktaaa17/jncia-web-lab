import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../src/App.tsx';
import { CliReferenceModal } from '../../src/components/CliReferenceModal.tsx';
import { ConnectLinkModal } from '../../src/components/ConnectLinkModal.tsx';
import { LabFileManagerModal } from '../../src/components/LabFileManagerModal.tsx';
import { LabPanel } from '../../src/components/LabPanel.tsx';
import { LeftRail } from '../../src/components/LeftRail.tsx';
import { NodeContextMenu } from '../../src/components/NodeContextMenu.tsx';
import { NodeInspector } from '../../src/components/NodeInspector.tsx';
import { QuickPingBar } from '../../src/components/QuickPingBar.tsx';
import { TerminalDock } from '../../src/components/TerminalDock.tsx';
import { TopBar } from '../../src/components/TopBar.tsx';
import { TopologyCanvas } from '../../src/components/TopologyCanvas.tsx';
import { gradeLab, verifyLabPopulated } from '../../src/labs/grader.ts';
import { getPresetById } from '../../src/labs/presets.ts';
import { LabStore } from '../../src/store/labStore.ts';
import { WorkspaceLibrary } from '../../src/store/workspaceLibrary.ts';

describe('UI component rendering and LabStore operations', () => {
  it('renders App, TopBar, LeftRail, TopologyCanvas, ConnectLinkModal, QuickPingBar, NodeInspector, LabPanel, and TerminalDock cleanly', () => {
    const preset = getPresetById('lab-3-static-routing')!;
    const store = new LabStore({ initialDocument: preset.document, skipStorageLoad: true });
    store.openTerminal('r1');
    store.openTerminal('pc1');
    const trace = store.runQuickPing('pc1', '10.2.2.20');

    const snap = store.getSnapshot();
    const report = gradeLab(preset, snap.document, snap.evaluation);
    const popStatus = verifyLabPopulated(preset, snap.document, snap.evaluation);

    const appHtml = renderToStaticMarkup(createElement(App, { store }));
    expect(appHtml).toContain('JNCIA Web Lab');
    expect(appHtml).toContain('R1');
    expect(appHtml).toContain('PC1');
    expect(appHtml).toContain('brand-watermark');
    expect(appHtml).toContain('oktanetflow.vercel.app');
    expect(appHtml).toContain('rel="noopener noreferrer"');

    const topBarHtml = renderToStaticMarkup(
      createElement(TopBar, {
        labName: preset.title,
        activeFolderPath: 'JN0-106 / Routing',
        nodeCount: snap.document.nodes.length,
        linkCount: snap.document.links.length,
        zoom: 1.2,
        gradeReport: report,
        labDrawerOpen: true,
        inspectorOpen: false,
        fileManagerOpen: false,
        hasSelectedNode: true,
        onRenameLab: vi.fn(),
        onOpenFileManager: vi.fn(),
        onToggleLabDrawer: vi.fn(),
        onToggleInspector: vi.fn(),
        onResetView: vi.fn(),
      }),
    );
    expect(topBarHtml).toContain('120%');
    expect(topBarHtml).toContain('Lab 0/3');
    expect(topBarHtml).toContain('topbar-lab-name-btn');
    expect(topBarHtml).toContain('JN0-106 / Routing');

    const lib = new WorkspaceLibrary({ seedDocument: snap.document });
    const folder = lib.createFolder('My Labs', null)!;
    lib.createLabFile('Core PTP', folder.id);
    const fmHtml = renderToStaticMarkup(
      createElement(LabFileManagerModal, {
        index: lib.getIndex(),
        currentDocName: snap.document.name,
        currentDocIsTracked: true,
        initialFolderId: null,
        onCreateFolder: vi.fn(),
        onRenameFolder: vi.fn(),
        onMoveFolder: vi.fn(),
        onDeleteFolder: vi.fn(),
        onCreateLab: vi.fn(),
        onSaveCurrentLabToFolder: vi.fn(),
        onOpenLab: vi.fn(),
        onRenameLabFile: vi.fn(),
        onMoveLabFile: vi.fn(),
        onDuplicateLabFile: vi.fn(),
        onDeleteLabFile: vi.fn(),
        onExportLabFile: vi.fn(),
        onExportBundle: vi.fn(),
        onImportJson: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(fmHtml).toContain('Lab File Manager');
    expect(fmHtml).toContain('My Labs');

    const railHtml = renderToStaticMarkup(
      createElement(LeftRail, {
        wireMode: true,
        quickPingOpen: true,
        labDrawerOpen: true,
        inspectorOpen: false,
        zoom: 1,
        onAddNode: vi.fn(),
        onToggleWireMode: vi.fn(),
        onToggleQuickPing: vi.fn(),
        onToggleLabDrawer: vi.fn(),
        onToggleInspector: vi.fn(),
        onZoomChange: vi.fn(),
        onResetView: vi.fn(),
        onExportJson: vi.fn(),
        onImportJsonFile: vi.fn(),
        onResetWorkspace: vi.fn(),
      }),
    );
    expect(railHtml).toContain('RTR');
    expect(railHtml).toContain('toggle-quick-ping');

    const canvasHtml = renderToStaticMarkup(
      createElement(TopologyCanvas, {
        nodes: snap.document.nodes,
        links: snap.document.links,
        evaluation: snap.evaluation,
        selectedNodeId: 'r1',
        wireMode: true,
        wireSourceNodeId: 'r1',
        lastTrace: trace,
        zoom: 1,
        pan: { x: 0, y: 0 },
        onPanChange: vi.fn(),
        onZoomChange: vi.fn(),
        onSelectNode: vi.fn(),
        onNodeActivate: vi.fn(),
        onInspectNode: vi.fn(),
        onDeleteNode: vi.fn(),
        onMoveNode: vi.fn(),
        onSelectWireSource: vi.fn(),
        onRequestConnect: vi.fn(),
        onDeleteLink: vi.fn(),
      }),
    );
    expect(canvasHtml).toContain('ge-0/0/0');
    expect(canvasHtml).toContain('Connect from R1');
    expect(canvasHtml).toContain('cable-handle-r1');
    expect(canvasHtml).toContain('delete-node-r1');

    const contextMenuHtml = renderToStaticMarkup(
      createElement(NodeContextMenu, {
        nodeId: 'r1',
        displayName: 'R1',
        role: 'router',
        x: 120,
        y: 80,
        hasFreePort: true,
        onOpenCli: vi.fn(),
        onConnect: vi.fn(),
        onInspect: vi.fn(),
        onDelete: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(contextMenuHtml).toContain('Open Console (CLI)');
    expect(contextMenuHtml).toContain('Delete R1');

    const modalHtml = renderToStaticMarkup(
      createElement(ConnectLinkModal, {
        sourceNode: snap.document.nodes[1]!,
        targetNode: snap.document.nodes[2]!,
        links: snap.document.links,
        evaluation: snap.evaluation,
        onConfirm: vi.fn(),
        onCancel: vi.fn(),
      }),
    );
    expect(modalHtml).toContain('Connect Cable:');
    expect(modalHtml).toContain('ge-0/0/2');

    const pingBarHtml = renderToStaticMarkup(
      createElement(QuickPingBar, {
        open: true,
        nodes: snap.document.nodes,
        evaluation: snap.evaluation,
        selectedNodeId: 'pc1',
        lastTrace: trace,
        onRunPing: vi.fn(),
        onClearTrace: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(pingBarHtml).toContain('FAIL:');

    const emptyInspectorHtml = renderToStaticMarkup(
      createElement(NodeInspector, {
        node: null,
        evaluation: snap.evaluation,
        links: [],
        onOpenTerminal: vi.fn(),
        onRenameNode: vi.fn(),
        onDeleteNode: vi.fn(),
        onDeleteLink: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(emptyInspectorHtml).toContain('Select a router, switch, or host PC');

    const inspectorHtml = renderToStaticMarkup(
      createElement(NodeInspector, {
        node: snap.document.nodes[1]!,
        evaluation: snap.evaluation,
        links: snap.document.links,
        onOpenTerminal: vi.fn(),
        onStartConnect: vi.fn(),
        onRenameNode: vi.fn(),
        onDeleteNode: vi.fn(),
        onDeleteLink: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(inspectorHtml).toContain('10.1.1.1/24');
    expect(inspectorHtml).toContain('Connect');

    const labPanelHtml = renderToStaticMarkup(
      createElement(LabPanel, {
        activeLabId: preset.id,
        gradeReport: report,
        populationStatus: popStatus,
        firstDeviceName: 'PC1',
        onOpenFirstDeviceCli: vi.fn(),
        onLoadPreset: vi.fn(),
        onCheckLab: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(labPanelHtml).toContain('Check Lab');
    expect(labPanelHtml).toContain('INCOMPLETE');
    expect(labPanelHtml).toContain('POPULATED OK');
    expect(labPanelHtml).toContain('Open PC1 CLI');

    const dockHtml = renderToStaticMarkup(
      createElement(TerminalDock, {
        openNodeIds: snap.openTerminalIds,
        activeNodeId: snap.activeTerminalId,
        nodes: snap.document.nodes,
        evaluation: snap.evaluation,
        getSession: (id) => store.getSession(id),
        getEvaluation: () => store.getSnapshot().evaluation,
        onSelectTab: vi.fn(),
        onCloseTab: vi.fn(),
      }),
    );
    expect(dockHtml).toContain('terminal-tab-r1');

    // Exercise additional LabStore actions
    store.moveNode('r1', { x: 280, y: 180 });
    store.renameNode('pc1', 'HOST-1');
    store.setActiveTerminal('r1');
    store.closeTerminal('pc1');
    expect(store.getSession('r1')?.execute('traceroute 10.0.12.2').output).toContain('R2');
    expect(store.getSession('r1')?.execute('clear firewall').output).toContain('Cleared');
    expect(store.addLink({ nodeId: 'r1', ifName: 'lo0' }, { nodeId: 'r2', ifName: 'ge-0/0/3' }).ok).toBe(false);
    expect(store.addLink({ nodeId: 'r1', ifName: 'ge-0/0/2' }, { nodeId: 'r1', ifName: 'ge-0/0/3' }).ok).toBe(false);
    store.deleteLink('l3-3');
    expect(store.getSnapshot().document.links).toHaveLength(2);
    expect(store.importJson('{bad').ok).toBe(false);
    store.resetWorkspace();
    expect(store.getSnapshot().document.nodes).toHaveLength(0);
    store.dispose();

    // Render v2 CLI Reference Modal & RSTP/OSPF Topology/Inspector overlays
    const cliRefHtml = renderToStaticMarkup(
      createElement(CliReferenceModal, {
        open: true,
        defaultRole: 'router',
        onClose: vi.fn(),
      }),
    );
    expect(cliRefHtml).toContain('Juniper CLI Explorer Reference');
    expect(cliRefHtml).toContain('cli-ref-search');

    const stpPreset = getPresetById('lab-7-rstp-redundancy')!;
    const stpStore = new LabStore({ initialDocument: stpPreset.document, skipStorageLoad: true });
    const stpSnap = stpStore.getSnapshot();
    const stpCanvasHtml = renderToStaticMarkup(
      createElement(TopologyCanvas, {
        nodes: stpSnap.document.nodes,
        links: stpSnap.document.links,
        evaluation: stpSnap.evaluation,
        selectedNodeId: 'sw3',
        wireMode: false,
        wireSourceNodeId: null,
        lastTrace: null,
        zoom: 1,
        pan: { x: 0, y: 0 },
        onPanChange: vi.fn(),
        onZoomChange: vi.fn(),
        onSelectNode: vi.fn(),
        onNodeActivate: vi.fn(),
        onInspectNode: vi.fn(),
        onDeleteNode: vi.fn(),
        onMoveNode: vi.fn(),
        onSelectWireSource: vi.fn(),
        onRequestConnect: vi.fn(),
        onDeleteLink: vi.fn(),
      }),
    );
    expect(stpCanvasHtml).toContain('BLK');

    const swInspectorHtml = renderToStaticMarkup(
      createElement(NodeInspector, {
        node: stpSnap.document.nodes.find((n) => n.id === 'sw3')!,
        evaluation: stpSnap.evaluation,
        links: stpSnap.document.links,
        onOpenTerminal: vi.fn(),
        onStartConnect: vi.fn(),
        onRenameNode: vi.fn(),
        onDeleteNode: vi.fn(),
        onDeleteLink: vi.fn(),
        onClose: vi.fn(),
      }),
    );
    expect(swInspectorHtml).toContain('Protocols');
    expect(swInspectorHtml).toContain('RSTP');
    stpStore.dispose();
  });
});
