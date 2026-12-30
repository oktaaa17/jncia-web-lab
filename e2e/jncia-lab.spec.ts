import { expect, test, type Page } from '@playwright/test';

async function typeCliLines(page: Page, nodeId: string, lines: readonly string[]) {
  const panel = page.locator(`[data-testid="terminal-panel-${nodeId}"]`);
  await expect(panel).toBeVisible();
  const textarea = panel.locator('.xterm-helper-textarea');
  await panel.click();
  await textarea.focus();
  for (const line of lines) {
    await page.keyboard.type(line);
    await page.keyboard.press('Enter');
  }
}

test('solves JNCIA Lab 3 via xterm.js CLI, verifies ping, passes Check Lab, and persists across reload', async ({
  page,
}) => {
  const externalRequests: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith('http://127.0.0.1:4173') && !url.startsWith('data:') && !url.startsWith('blob:')) {
      externalRequests.push(url);
    }
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'JNCIA Web Lab' })).toBeVisible();

  // Load Lab 3: Interfaces & Static Routing
  await page.getByTestId('load-preset-lab-3-static-routing').click();
  await expect(page.getByTestId('canvas-node-r1')).toBeVisible();
  await expect(page.getByTestId('canvas-node-r2')).toBeVisible();
  await expect(page.getByTestId('canvas-node-pc1')).toBeVisible();

  // Configure static route on R1 in xterm.js
  await page.getByTestId('canvas-node-r1').click();
  await typeCliLines(page, 'r1', [
    'configure',
    'set routing-options static route 10.2.2.0/24 next-hop 10.0.12.2',
    'commit',
    'exit',
  ]);

  // Configure return static route on R2 in xterm.js
  await page.getByTestId('canvas-node-r2').click();
  await typeCliLines(page, 'r2', [
    'configure',
    'set routing-options static route 10.1.1.0/24 next-hop 10.0.12.1',
    'commit',
    'exit',
  ]);

  // Verify ping from PC1 in Linux host CLI
  await page.getByTestId('canvas-node-pc1').click();
  await typeCliLines(page, 'pc1', ['ping 10.2.2.20 -c 2']);
  await expect(page.getByTestId('terminal-panel-pc1')).toContainText('0% packet loss');

  // Run Check Lab and confirm PASS (3/3)
  await page.getByTestId('check-lab-btn').click();
  const report = page.getByTestId('grade-report');
  await expect(report).toContainText('PASS');
  await expect(report).toContainText('3/3');

  // Reload browser and confirm state persisted from localStorage
  await page.reload();
  await expect(page.getByTestId('canvas-node-r1')).toBeVisible();
  await page.getByTestId('check-lab-btn').click();
  await expect(page.getByTestId('grade-report')).toContainText('PASS');
  await expect(page.getByTestId('grade-report')).toContainText('3/3');

  // Zero external network requests
  expect(externalRequests).toEqual([]);
});

test('connects two blank routers via PNETLab drag-to-connect modal, configures PTP link, and verifies ping + green hop highlight', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  // Close lab drawer to work on a clean scratch canvas
  const closeDrawer = page.getByRole('button', { name: 'Close labs panel' });
  if (await closeDrawer.isVisible()) {
    await closeDrawer.click();
  }

  // Add two blank routers (+ Router twice)
  const addRouterBtn = page.getByRole('button', { name: '+ Router' });
  await addRouterBtn.click();
  await addRouterBtn.click();

  const r1Node = page.getByTestId('canvas-node-r1');
  const r2Node = page.getByTestId('canvas-node-r2');
  await expect(r1Node).toBeVisible();
  await expect(r2Node).toBeVisible();

  // Drag PNETLab cable handle from R1 onto R2
  await r1Node.hover();
  const handleR1 = page.getByTestId('cable-handle-r1');
  const hBox = (await handleR1.boundingBox())!;
  const r2Box = (await r2Node.boundingBox())!;

  await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(r2Box.x + r2Box.width / 2, r2Box.y + r2Box.height / 2, { steps: 10 });
  await page.mouse.up();

  // ConnectLinkModal opens with ge-0/0/0 pre-selected on both routers
  const modal = page.getByTestId('connect-link-modal');
  await expect(modal).toBeVisible();
  await expect(page.getByTestId('connect-if-a')).toHaveValue('ge-0/0/0');
  await expect(page.getByTestId('connect-if-b')).toHaveValue('ge-0/0/0');
  await page.getByTestId('connect-link-submit').click();
  await expect(modal).toBeHidden();

  // Cable is drawn on canvas
  await expect(page.locator('[data-testid^="canvas-link-"]')).toHaveCount(1);

  // Add a second parallel cable (ge-0/0/1 <-> ge-0/0/1) to verify multi-link support
  await r1Node.hover();
  await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(r2Box.x + r2Box.width / 2, r2Box.y + r2Box.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('connect-if-a')).toHaveValue('ge-0/0/1');
  await expect(page.getByTestId('connect-if-b')).toHaveValue('ge-0/0/1');
  await page.getByTestId('connect-link-submit').click();
  await expect(page.locator('[data-testid^="canvas-link-"]')).toHaveCount(2);

  // Configure blank R1 and R2 with mandatory root-authentication + PTP IPs on ge-0/0/0
  await r1Node.click();
  await typeCliLines(page, 'r1', [
    'configure',
    'set system host-name R1',
    'set system root-authentication plain-text-password Juniper123!',
    'set interfaces ge-0/0/0 unit 0 family inet address 10.0.0.1/30',
    'commit',
    'exit',
  ]);

  await r2Node.click();
  await typeCliLines(page, 'r2', [
    'configure',
    'set system host-name R2',
    'set system root-authentication plain-text-password Juniper123!',
    'set interfaces ge-0/0/0 unit 0 family inet address 10.0.0.2/30',
    'commit',
    'exit',
  ]);

  // Open floating Quick Ping pill from Left Rail and test R1 -> 10.0.0.2
  await page.getByTestId('toggle-quick-ping').click();
  await page.getByTestId('quick-ping-source').selectOption('r1');
  await page.getByTestId('quick-ping-target').fill('10.0.0.2');
  await page.getByTestId('quick-ping-btn').click();

  await expect(page.getByTestId('quick-ping-status')).toContainText('OK: 10.0.0.1 → 10.0.0.2');
  await expect(r1Node).toHaveClass(/trace-ok/);
  await expect(r2Node).toHaveClass(/trace-ok/);

  // Verify real CLI ping in R1 terminal too
  await r1Node.click();
  await typeCliLines(page, 'r1', ['ping 10.0.0.2 count 2']);
  await expect(page.getByTestId('terminal-panel-r1')).toContainText('0% packet loss');
});

test('loads Lab 2 with clear populated verification, baseline status, full solve via CLI, and fits Lab 3 inside viewport', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  // Load Lab 2 and verify green success banner + populated verification + baseline checks
  await page.getByTestId('load-preset-lab-2-commit-rollback-rescue').click();

  const banner = page.getByTestId('app-notice-banner');
  await expect(banner).toHaveClass(/success/);
  await expect(banner).toContainText('populated OK');
  await expect(banner).toContainText('1 rollback');

  const popStatus = page.getByTestId('lab-population-status');
  await expect(popStatus).toContainText('POPULATED OK');
  await expect(popStatus).toContainText('R1-BROKEN');
  await expect(popStatus).toContainText('1 rollback');

  // Baseline checks immediately show 0/3 (proving broken state loaded as intended)
  const report = page.getByTestId('grade-report');
  await expect(report).toContainText('0/3');

  // Open CLI directly via the Active Lab quick-launch button and solve Lab 2
  await page.getByTestId('open-lab-cli-btn').click();
  await typeCliLines(page, 'r1', [
    'configure',
    'rollback 1',
    'commit',
    'exit',
    'request system configuration rescue save',
  ]);

  await page.getByTestId('check-lab-btn').click();
  await expect(report).toContainText('PASS');
  await expect(report).toContainText('3/3');

  // Switching to Lab 3 scrolls drawer to top and auto-fits all 4 nodes inside the canvas without clipping even when terminal opens
  await page.getByTestId('load-preset-lab-3-static-routing').click();
  await page.getByTestId('canvas-node-r1').click();
  await expect(page.getByTestId('terminal-panel-r1')).toBeVisible();
  await page.waitForTimeout(150);

  const fitCheck = await page.evaluate(() => {
    const drawer = document.querySelector('.lab-drawer');
    const canvas = document.querySelector('.topology-canvas')!.getBoundingClientRect();
    const nodes = [...document.querySelectorAll('[data-node-id]')].map((el) => el.getBoundingClientRect());
    const maxRight = Math.max(...nodes.map((r) => Math.round(r.right)));
    const maxBottom = Math.max(...nodes.map((r) => Math.round(r.bottom)));
    return {
      drawerScrollTop: drawer?.scrollTop ?? -1,
      maxRight,
      maxBottom,
      canvasRight: Math.round(canvas.right),
      canvasBottom: Math.round(canvas.bottom),
      inspectorPresent: Boolean(document.querySelector('.inspector')),
    };
  });
  expect(fitCheck.drawerScrollTop).toBe(0);
  expect(fitCheck.maxRight).toBeLessThanOrEqual(fitCheck.canvasRight);
  expect(fitCheck.maxBottom).toBeLessThanOrEqual(fitCheck.canvasBottom);
  expect(fitCheck.inspectorPresent).toBe(false);
});

test('supports interactive Junos plain-text-password prompt and live auto-progressing Lab 1 checks without clicking Check Lab', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  await page.getByTestId('load-preset-lab-1-initial-setup').click();
  const report = page.getByTestId('grade-report');
  await expect(report).toContainText('0/4');

  // Open R1 CLI and stage hostname in candidate (before commit -> shows PENDING COMMIT live)
  await page.getByTestId('open-lab-cli-btn').click();
  await typeCliLines(page, 'r1', ['configure', 'set system host-name CORE-R1']);
  await expect(report).toContainText('[PENDING COMMIT]');

  // Set root-authentication via authentic interactive plain-text-password prompt + commit
  await typeCliLines(page, 'r1', [
    'set system root-authentication plain-text-password',
    'Juniper123!',
    'Juniper123!',
    'commit',
  ]);
  await expect(page.getByTestId('terminal-panel-r1')).toContainText('New password:');
  await expect(page.getByTestId('terminal-panel-r1')).toContainText('Retype new password:');
  await expect(page.getByTestId('terminal-panel-r1')).toContainText('commit complete');

  // Progress automatically advances to 2/4 without clicking Check Lab!
  await expect(report).toContainText('2/4');
  await expect(report).toContainText('IN PROGRESS');

  // Complete remaining user + dot-unit lo0.0 shorthand config and commit -> auto-completes to PASS 4/4!
  await typeCliLines(page, 'r1', [
    'set sys log user netops class super-user',
    'set int lo0.0 fam inet addr 1.1.1.1/32',
    'commit',
  ]);
  await expect(report).toContainText('PASS');
  await expect(report).toContainText('4/4');
});

test('deletes devices directly from canvas via hover X (+ Undo), right-click PNETLab menu, and Delete key without affecting terminal typing', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  await page.getByTestId('load-preset-lab-3-static-routing').click();
  await expect(page.locator('[data-testid^="canvas-node-"]')).toHaveCount(4);
  await expect(page.locator('[data-testid^="canvas-link-"]')).toHaveCount(3);
  await expect(page.locator('.inspector')).toHaveCount(0);

  // 1. Delete via quick hover/selected X button directly on canvas + restore via Undo toast
  const r1 = page.getByTestId('canvas-node-r1');
  await r1.hover();
  await page.getByTestId('delete-node-r1').click();
  await expect(r1).toHaveCount(0);
  await expect(page.locator('[data-testid^="canvas-link-"]')).toHaveCount(1);

  const undoBtn = page.getByTestId('toast-undo-btn');
  await expect(undoBtn).toBeVisible();
  await undoBtn.click();
  await expect(r1).toBeVisible();
  await expect(page.locator('[data-testid^="canvas-link-"]')).toHaveCount(3);

  // 2. Delete via PNETLab right-click context menu
  const pc2 = page.getByTestId('canvas-node-pc2');
  await pc2.click({ button: 'right' });
  const ctxMenu = page.getByTestId('node-context-menu');
  await expect(ctxMenu).toBeVisible();
  await expect(ctxMenu).toContainText('Open Console (CLI)');
  await expect(ctxMenu).toContainText('Delete PC2');
  await page.getByTestId('ctx-delete-node').click();
  await expect(ctxMenu).toBeHidden();
  await expect(pc2).toHaveCount(0);
  await expect(page.locator('[data-testid^="canvas-link-"]')).toHaveCount(2);

  // 3. Backspace inside xterm.js must NOT delete the selected device
  await r1.click();
  const termPanel = page.getByTestId('terminal-panel-r1');
  await expect(termPanel).toBeVisible();
  await termPanel.click();
  await termPanel.locator('.xterm-helper-textarea').focus();
  await page.keyboard.type('shw');
  await page.keyboard.press('Backspace');
  await expect(r1).toBeVisible();

  // 4. Delete key while a canvas device node itself is focused deletes it
  const pc1 = page.getByTestId('canvas-node-pc1');
  await pc1.focus();
  await page.keyboard.press('Delete');
  await expect(pc1).toHaveCount(0);
  await expect(page.locator('[data-testid^="canvas-link-"]')).toHaveCount(1);
});

test('renames Untitled JNCIA Lab inline, exports with specific filename, and manages nested folders & lab files with auto-save switching', async ({
  page,
}) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  // Close labs drawer for clean workspace
  const closeDrawer = page.getByRole('button', { name: 'Close labs panel' });
  if (await closeDrawer.isVisible()) {
    await closeDrawer.click();
  }

  // 1. Rename "Untitled JNCIA Lab" inline in TopBar -> "Core PTP Lab 1"
  const nameBtn = page.getByTestId('topbar-lab-name-btn');
  await expect(nameBtn).toContainText('Untitled JNCIA Lab');
  await nameBtn.click();
  const nameInput = page.getByTestId('topbar-lab-name-input');
  await expect(nameInput).toBeVisible();
  await nameInput.fill('Core PTP Lab 1');
  await nameInput.press('Enter');
  await expect(nameBtn).toContainText('Core PTP Lab 1');

  // Add 1 router to Core PTP Lab 1 and verify Export downloads "core-ptp-lab-1.json"
  await page.getByRole('button', { name: '+ Router' }).click();
  await expect(page.locator('[data-testid^="canvas-node-"]')).toHaveCount(1);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('core-ptp-lab-1.json');

  // 2. Open PNETLab File Manager and create nested folders: JN0-106 / Static Practice
  await page.getByTestId('open-file-manager').click();
  const fmModal = page.getByTestId('lab-file-manager-modal');
  await expect(fmModal).toBeVisible();
  await expect(fmModal).toContainText('Core PTP Lab 1');

  await page.getByTestId('fm-new-folder-btn').click();
  await page.getByTestId('fm-create-input').fill('JN0-106');
  await page.getByTestId('fm-create-submit').click();

  await fmModal.getByRole('button', { name: 'JN0-106' }).click();
  await page.getByTestId('fm-new-folder-btn').click();
  await page.getByTestId('fm-create-input').fill('Static Practice');
  await page.getByTestId('fm-create-submit').click();

  await fmModal.getByRole('button', { name: 'Static Practice' }).click();

  // 3. Create new lab "Static Lab B" inside JN0-106 / Static Practice
  await page.getByTestId('fm-new-lab-btn').click();
  await page.getByTestId('fm-create-input').fill('Static Lab B');
  await page.getByTestId('fm-create-submit').click();
  await expect(fmModal).toBeHidden();

  await expect(page.getByTestId('topbar-lab-name-btn')).toContainText('Static Lab B');
  await expect(page.getByTestId('topbar-files-btn')).toContainText('JN0-106 / Static Practice');
  await expect(page.locator('[data-testid^="canvas-node-"]')).toHaveCount(0);

  // Add 2 devices inside Static Lab B (Router + Switch)
  await page.getByRole('button', { name: '+ Router' }).click();
  await page.getByRole('button', { name: '+ Switch' }).click();
  await expect(page.locator('[data-testid^="canvas-node-"]')).toHaveCount(2);

  // 4. Switch back to Core PTP Lab 1 (in Root) -> confirm its 1 router was preserved
  await page.getByTestId('open-file-manager').click();
  await page.getByTestId('fm-crumb-root').click();
  await fmModal.getByRole('button', { name: /Core PTP Lab 1/ }).click();
  await expect(fmModal).toBeHidden();
  await expect(page.getByTestId('topbar-lab-name-btn')).toContainText('Core PTP Lab 1');
  await expect(page.locator('[data-testid^="canvas-node-"]')).toHaveCount(1);

  // 5. Switch back to Static Lab B -> confirm its 2 devices were preserved & survive reload
  await page.getByTestId('open-file-manager').click();
  await fmModal.getByRole('button', { name: 'JN0-106' }).click();
  await fmModal.getByRole('button', { name: 'Static Practice' }).click();
  await fmModal.getByRole('button', { name: /Static Lab B/ }).click();
  await expect(page.locator('[data-testid^="canvas-node-"]')).toHaveCount(2);

  await page.reload();
  await expect(page.getByTestId('topbar-lab-name-btn')).toContainText('Static Lab B');
  await expect(page.getByTestId('topbar-files-btn')).toContainText('JN0-106 / Static Practice');
  await expect(page.locator('[data-testid^="canvas-node-"]')).toHaveCount(2);
});

test('v2 real-case suite: solves Lab 8 OSPF & Lab 10 uRPF/Protect-RE, renders Lab 7 RSTP BLK badge, searches CLI Reference modal, and maintains CLS = 0', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.addInitScript(() => {
    const win = window as unknown as { __clsTotal?: number };
    win.__clsTotal = 0;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const ls = entry as unknown as { hadRecentInput?: boolean; value?: number };
          if (!ls.hadRecentInput && typeof ls.value === 'number') {
            win.__clsTotal = (win.__clsTotal ?? 0) + ls.value;
          }
        }
      }).observe({ type: 'layout-shift', buffered: true });
    } catch {
      // ignore if browser build lacks layout-shift observer
    }
  });

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  // 1. Load Lab 8: Multi-Area OSPFv2 Troubleshooting and solve via xterm.js CLI
  await page.getByTestId('load-preset-lab-8-ospf-multi-area').click();
  await expect(page.getByTestId('canvas-node-r3')).toBeVisible();
  await page.getByTestId('canvas-node-r3').click();
  await typeCliLines(page, 'r3', [
    'configure',
    'delete protocols ospf area 0.0.0.2',
    'set protocols ospf area 0.0.0.1 interface ge-0/0/0.0',
    'set protocols ospf area 0.0.0.1 interface lo0.0 passive',
    'commit',
    'exit',
    'show ospf neighbor',
  ]);
  await expect(page.getByTestId('terminal-panel-r3')).toContainText('Full');
  await page.getByTestId('check-lab-btn').click();
  await expect(page.getByTestId('grade-report')).toContainText('PASS');
  await expect(page.getByTestId('grade-report')).toContainText('3/3');

  // 2. Load Lab 7: RSTP Root Bridge & Failover and verify RSTP BLK badge renders on canvas
  await page.getByTestId('load-preset-lab-7-rstp-redundancy').click();
  await expect(page.getByTestId('canvas-node-sw1')).toBeVisible();
  await expect(page.locator('svg.canvas-svg')).toContainText('BLK');

  // 3. Load Lab 10: uRPF + Protect-RE + deactivate and solve via xterm.js CLI
  await page.getByTestId('load-preset-lab-10-urpf-protect-re').click();
  await page.getByTestId('canvas-node-r2').click();
  await typeCliLines(page, 'r2', [
    'configure',
    'deactivate firewall family inet filter PROTECT-RE term DENY-ALL',
    'set interfaces ge-0/0/0 unit 0 family inet rpf-check',
    'commit',
    'exit',
  ]);
  await page.getByTestId('check-lab-btn').click();
  await expect(page.getByTestId('grade-report')).toContainText('PASS');
  await expect(page.getByTestId('grade-report')).toContainText('3/3');

  // 4. Open lazy Juniper CLI Explorer Quick Reference modal, search router & switch syntax, close via Escape
  await page.getByTestId('open-cli-reference').click();
  const refModal = page.getByTestId('cli-reference-modal');
  await expect(refModal).toBeVisible();
  const searchInput = page.getByTestId('cli-ref-search');
  await searchInput.fill('ospf');
  await expect(page.getByTestId('cli-ref-results')).toContainText('set protocols ospf');
  await refModal.getByRole('tab', { name: 'EX/QFX ELS Switch' }).click();
  await searchInput.fill('rstp');
  await expect(page.getByTestId('cli-ref-results')).toContainText('set protocols rstp');
  await page.keyboard.press('Escape');
  await expect(refModal).toBeHidden();

  // 5. Verify CLS = 0.00 and zero runtime page errors
  const cls = await page.evaluate(() => (window as unknown as { __clsTotal?: number }).__clsTotal ?? 0);
  expect(cls).toBe(0);
  expect(pageErrors).toEqual([]);
});
