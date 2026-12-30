import { describe, expect, it, vi } from 'vitest';
import {
  createEmptyDeviceConfig,
  getDefaultInterfaces,
  type DeviceNode,
} from '../../src/engine/types.ts';
import { LineEditor } from '../../src/engine/lineEditor.ts';
import { applyOutputPipes, splitPipeSegments } from '../../src/engine/pipes.ts';
import { CLISession } from '../../src/engine/cliSession.ts';

function makeRouterNode(name = 'R1'): DeviceNode {
  return {
    id: 'r1',
    role: 'router',
    name,
    position: { x: 0, y: 0 },
    interfaces: getDefaultInterfaces('router'),
    config: createEmptyDeviceConfig(),
  };
}

function makeHostNode(name = 'PC1'): DeviceNode {
  return {
    id: 'pc1',
    role: 'host',
    name,
    position: { x: 0, y: 0 },
    interfaces: getDefaultInterfaces('host'),
    config: createEmptyDeviceConfig(),
    hostState: {
      ipv4: '10.0.1.10/24',
      gateway: '10.0.1.1',
      adminUp: true,
    },
  };
}

describe('LineEditor', () => {
  it('handles typing, cursor movement, backspace, history, Tab, ?, and Ctrl+C', () => {
    const ed = new LineEditor();
    expect(ed.feed('show ver')).toEqual([]);
    expect(ed.getBuffer()).toBe('show ver');

    // Backspace twice and finish typing
    ed.feed('\x7f\x7f');
    expect(ed.getBuffer()).toBe('show v');

    // Left arrow & insert
    ed.feed('\x1b[D');
    ed.feed('x');
    expect(ed.getBuffer()).toBe('show xv');

    // Ctrl+C clears buffer and emits interrupt
    const interrupt = ed.feed('\x03');
    expect(interrupt).toEqual([{ type: 'interrupt' }]);
    expect(ed.getBuffer()).toBe('');

    // Enter commits to history; Up retrieves it
    const submit = ed.feed('configure\r');
    expect(submit).toEqual([{ type: 'submit', line: 'configure' }]);
    expect(ed.getBuffer()).toBe('');

    ed.feed('\x1b[A');
    expect(ed.getBuffer()).toBe('configure');

    // Tab and ? emit completion/help events
    ed.setBuffer('sh int');
    expect(ed.feed('\t')).toEqual([{ type: 'complete', buffer: 'sh int' }]);
    expect(ed.feed('?')).toEqual([{ type: 'help', buffer: 'sh int' }]);

    // Secret mode allows '?' literally and does not record secret in history
    ed.clearBuffer();
    const historyCountBefore = ed.getHistory().length;
    const secretSubmit = ed.feed('Pass?123!\r', { secretMode: true });
    expect(secretSubmit).toEqual([{ type: 'submit', line: 'Pass?123!' }]);
    expect(ed.getHistory()).toHaveLength(historyCountBefore);

    // Ctrl+W deletes word, Ctrl+K kills to end, Ctrl+D emits eof on empty buffer, Spacebar triggers space-complete
    ed.setBuffer('set interfaces ge-0/0/0');
    ed.feed('\x17');
    expect(ed.getBuffer()).toBe('set interfaces ');
    ed.feed('\x01\x1b[C\x1b[C\x1b[C\x0b');
    expect(ed.getBuffer()).toBe('set');
    ed.clearBuffer();
    expect(ed.feed('\x04')).toEqual([{ type: 'eof' }]);
    ed.setBuffer('sh');
    expect(ed.feed(' ', { spaceComplete: true })).toEqual([{ type: 'space-complete', buffer: 'sh' }]);
  });
});

describe('pipes', () => {
  it('parses chained pipes and filters output with match, except, count, and last', () => {
    const parsed = splitPipeSegments('show configuration | display set | match ge-0/0/0 | count');
    expect(parsed.command).toBe('show configuration');
    expect(parsed.displaySet).toBe(true);
    expect(parsed.outputPipes).toHaveLength(2);

    const sample = [
      'set system host-name R1',
      'set interfaces ge-0/0/0 unit 0 family inet address 10.0.1.1/24',
      'set interfaces ge-0/0/1 unit 0 family inet address 10.0.2.1/24',
      'set interfaces ge-0/0/0 description "LAN"',
    ].join('\n');

    expect(applyOutputPipes(sample, parsed.outputPipes)).toBe('Count: 2 lines');

    const exceptParsed = splitPipeSegments('show | except ge-0/0/1 | last 2');
    const filtered = applyOutputPipes(sample, exceptParsed.outputPipes);
    expect(filtered.split('\n')).toHaveLength(2);
    expect(filtered).not.toContain('ge-0/0/1');
  });
});

describe('CLISession (Junos router)', () => {
  it('drives a full headless Junos session with edit, set, show | compare, commit, pipes, rollback, and rescue', () => {
    const onCommit = vi.fn();
    const session = new CLISession(makeRouterNode('R1'), { onCommit });

    expect(session.getPrompt()).toBe('lab@R1> ');

    const enter = session.execute('configure');
    expect(enter.output).toContain('Entering configuration mode');
    expect(session.getPrompt()).toBe('lab@R1# ');

    // Configure hostname, root-auth, and an interface using edit/up/top
    session.execute('set system host-name CORE-R1');
    session.execute('set system root-authentication plain-text-password Juniper123!');
    session.execute('edit interfaces ge-0/0/0 unit 0 family inet');
    expect(session.getEditPath()).toEqual(['interfaces', 'ge-0/0/0', 'unit', '0', 'family', 'inet']);

    session.execute('set address 10.0.1.1/24');
    session.execute('top');
    expect(session.getEditPath()).toEqual([]);

    // show | compare shows pending changes
    const cmp = session.execute('show | compare');
    expect(cmp.output).toContain('host-name CORE-R1;');
    expect(cmp.output).toContain('address 10.0.1.1/24;');
    expect(cmp.output).toContain('+   system {');

    // commit promotes candidate, updates prompt hostname, notifies listener
    const commitRes = session.execute('commit');
    expect(commitRes.didCommit).toBe(true);
    expect(commitRes.output).toContain('commit complete');
    expect(session.getPrompt()).toBe('lab@CORE-R1# ');
    expect(onCommit).toHaveBeenCalledTimes(1);

    // run operational command from config mode with pipes
    const piped = session.execute('run show configuration | display set | match address | count');
    expect(piped.output).toBe('Count: 1 lines');

    // Exit to operational mode and save rescue config
    session.execute('exit');
    expect(session.getPrompt()).toBe('lab@CORE-R1> ');
    expect(session.execute('request system configuration rescue save').output).toContain('Rescue configuration saved');

    // Syslog and system commands work
    expect(session.execute('show log messages').output).toContain('UI_COMMIT');
    expect(session.execute('show system users').output).toContain('lab');

    // ? help and Tab completion work headlessly
    expect(session.getHelp('show ')).toContain('interfaces');
    expect(session.complete('sh conf').completedLine).toBe('show configuration ');
  });

  it('rejects commit without root-authentication and lets user recover via rollback 0', () => {
    const session = new CLISession(makeRouterNode('R1'));
    session.execute('configure');
    session.execute('set system host-name BROKEN');
    const badCommit = session.execute('commit');
    expect(badCommit.didCommit).toBe(false);
    expect(badCommit.output).toContain('root-authentication');

    session.execute('rollback 0');
    expect(session.execute('show | compare').output).toBe('');
  });

  it('prompts interactively for New password / Retype new password on plain-text-password and commits cleanly', () => {
    const session = new CLISession(makeRouterNode('R1'));
    session.execute('configure');
    session.execute('set system host-name CORE-R1');

    // Interactive password prompt (real Junos style — no inline password)
    const startPrompt = session.execute('set system root-authentication plain-text-password');
    expect(session.isExpectingSecret()).toBe(true);
    expect(startPrompt.prompt).toBe('New password: ');

    const retypePrompt = session.execute('Juniper?123!');
    expect(session.isExpectingSecret()).toBe(true);
    expect(retypePrompt.prompt).toBe('Retype new password: ');

    // Mismatch fails safely and returns to config prompt
    const mismatch = session.execute('WrongPass!');
    expect(mismatch.error).toContain('do not match');
    expect(session.isExpectingSecret()).toBe(false);
    expect(session.getPrompt()).toBe('lab@R1# ');

    // Matching password stores encrypted-password and lets commit succeed
    session.execute('set system root-authentication plain-text-password');
    session.execute('Juniper?123!');
    const matched = session.execute('Juniper?123!');
    expect(matched.error).toBeUndefined();
    expect(session.isExpectingSecret()).toBe(false);

    const commitRes = session.execute('commit');
    expect(commitRes.didCommit).toBe(true);
    expect(session.execute('show | display set').output).toContain('encrypted-password');

    // Ctrl+C cancels an active password prompt
    session.execute('set system login user netops authentication plain-text-password');
    expect(session.isExpectingSecret()).toBe(true);
    session.cancelPendingPrompt();
    expect(session.isExpectingSecret()).toBe(false);
    expect(session.getPrompt()).toBe('lab@CORE-R1# ');
  });

  it('supports dot-unit shorthand, unique keyword prefix resolution, typo rejection, rollback compare, and uncommitted exit warning', () => {
    const session = new CLISession(makeRouterNode('R1'));
    session.execute('configure');

    // Unique prefix abbreviations & dot-unit shorthand normalize cleanly
    expect(session.execute('set sys host CORE-R1').error).toBeUndefined();
    expect(session.execute('set sys root plain Juniper123!').error).toBeUndefined();
    expect(session.execute('set int ge-0/0/0.0 fam inet addr 10.0.0.1/30').error).toBeUndefined();
    expect(session.execute('set int lo0.0 fam inet addr 1.1.1.1/32').error).toBeUndefined();

    // Typos at known hierarchy levels are rejected instead of polluting candidate config
    const typo = session.execute('set system hostnmae BAD');
    expect(typo.error).toContain('unknown statement');

    // Commit v1, then edit hostname and commit v2
    expect(session.execute('commit').didCommit).toBe(true);
    const activeSet = session.execute('run show configuration | display set').output;
    expect(activeSet).toContain('set system host-name CORE-R1');
    expect(activeSet).toContain('set interfaces ge-0/0/0 unit 0 family inet address 10.0.0.1/30');
    expect(activeSet).toContain('set interfaces lo0 unit 0 family inet address 1.1.1.1/32');

    session.execute('set system host-name CORE-R1-V2');
    expect(session.execute('commit').didCommit).toBe(true);

    // Uncommitted edit triggers reminder on shared exit
    session.execute('set system host-name UNCOMMITTED');
    const exitRes = session.execute('exit');
    expect(exitRes.output).toContain('uncommitted changes');

    // Operational: show system rollback 1 compare 0
    const rbCmp = session.execute('show system rollback 1 compare 0');
    expect(rbCmp.error).toBeUndefined();
    expect(rbCmp.output).toContain('-   host-name CORE-R1;');
    expect(rbCmp.output).toContain('+   host-name CORE-R1-V2;');
  });

  it('supports deactivate/activate, protect/unprotect, copy, insert, bracket lists, wildcard range, caret errors, and commit check confirming confirmed (V2-04)', () => {
    const session = new CLISession(makeRouterNode('R1'));
    session.execute('configure');
    session.execute('set system host-name EDGE-R1');
    session.execute('set system root-authentication plain-text-password Juniper123!');

    // Bracketed multi-value set
    expect(
      session.execute('set firewall family inet filter EDGE term T1 from protocol [ tcp udp ]').error,
    ).toBeUndefined();
    session.execute('set firewall family inet filter EDGE term T1 then accept');
    session.execute('set firewall family inet filter EDGE term T2 then discard');

    // Copy term T1 to term T3, then insert T3 before T1
    expect(
      session.execute('copy firewall family inet filter EDGE term T1 to term T3').error,
    ).toBeUndefined();
    expect(
      session.execute('insert firewall family inet filter EDGE term T3 before term T1').error,
    ).toBeUndefined();
    const fwShow = session.execute('show firewall').output;
    expect(fwShow.indexOf('term T3')).toBeLessThan(fwShow.indexOf('term T1'));

    // Wildcard range set across interfaces ge-0/0/[0-2]
    expect(
      session.execute('wildcard range set interfaces ge-0/0/[0-2] description "Edge Port"').error,
    ).toBeUndefined();
    const ifSet = session.execute('show interfaces | display set').output;
    expect(ifSet).toContain('set interfaces ge-0/0/0 description "Edge Port"');
    expect(ifSet).toContain('set interfaces ge-0/0/1 description "Edge Port"');
    expect(ifSet).toContain('set interfaces ge-0/0/2 description "Edge Port"');

    // Deactivate & activate
    expect(session.execute('deactivate interfaces ge-0/0/1').error).toBeUndefined();
    expect(session.execute('show interfaces').output).toContain('inactive: ge-0/0/1 {');
    expect(session.execute('activate interfaces ge-0/0/1').error).toBeUndefined();
    expect(session.execute('show interfaces').output).not.toContain('inactive: ge-0/0/1 {');

    // Protect prevents delete/set until unprotect
    expect(session.execute('protect interfaces ge-0/0/0').error).toBeUndefined();
    const blockedDel = session.execute('delete interfaces ge-0/0/0');
    expect(blockedDel.error).toContain('protected');
    expect(session.execute('unprotect interfaces ge-0/0/0').error).toBeUndefined();
    expect(session.execute('delete interfaces ge-0/0/0').error).toBeUndefined();

    // Syntax error displays caret (^) beneath offending token
    const caretErr = session.execute('set system hostnmae BAD');
    expect(caretErr.error).toContain('^');

    // commit confirmed + commit check confirms pending commit (authentic Junos!)
    expect(session.execute('commit confirmed 2').didCommit).toBe(true);
    expect(session.getConfigState().confirmedPending).toBeDefined();
    const confirmViaCheck = session.execute('commit check');
    expect(confirmViaCheck.error).toBeUndefined();
    expect(confirmViaCheck.output).toContain('confirmed');
    expect(session.getConfigState().confirmedPending).toBeUndefined();

    // commit synchronize accepted cleanly
    session.execute('set system host-name EDGE-R1-SYNC');
    expect(session.execute('commit synchronize').didCommit).toBe(true);
  });

  it('supports extended pipes (xml/json/find/trim), help apropos, chassis/system ops, and reboot/zeroize (V2-06)', () => {
    const session = new CLISession(makeRouterNode('R1'));
    session.execute('configure');
    session.execute('set system host-name CORE-MX');
    session.execute('set system root-authentication plain-text-password Juniper123!');
    session.execute('set interfaces ge-0/0/0 description "Uplink-1"');
    session.execute('commit');
    session.execute('exit');

    expect(session.execute('show configuration | display xml').output).toContain('<host-name>CORE-MX</host-name>');
    const jsonOut = session.execute('show configuration | display json').output;
    expect(JSON.parse(jsonOut).configuration.system['host-name']).toBe('CORE-MX');

    expect(session.execute('show configuration | display set | find interfaces').output).toMatch(
      /^set interfaces/,
    );
    expect(session.execute('show configuration | display set | trim 4').output).toMatch(/^system /);

    expect(session.execute('help apropos hostname').output).toContain('host-name');
    expect(session.execute('show system storage').output).toContain('/var/home/lab');
    expect(session.execute('show system processes').output).toContain('rpd');
    expect(session.execute('show system alarms').output).toContain('No alarms');
    expect(session.execute('clear arp').output).toContain('Cleared ARP');

    // Reboot preserves active config but discards uncommitted candidate edits
    session.execute('configure');
    session.execute('set system host-name UNSAVED');
    session.execute('exit');
    expect(session.execute('request system reboot').output).toContain('Rebooting CORE-MX');
    expect(session.execute('show configuration | display set').output).toContain('CORE-MX');

    // Zeroize resets active config completely
    expect(session.execute('request system zeroize').output).toContain('zeroize complete');
    expect(session.execute('show configuration | display set').output).toBe('');
  });
});

describe('CLISession (Linux host)', () => {
  it('supports ip addr, ip link, ip route, arp -n, hostname, and ping hooks', () => {
    const onHostStateChange = vi.fn();
    const runPing = vi.fn().mockReturnValue('64 bytes from 10.0.1.1: icmp_seq=1 ttl=64 time=1.2 ms');
    const session = new CLISession(makeHostNode('PC1'), {
      onHostStateChange,
      runPing,
    });

    expect(session.getPrompt()).toBe('root@PC1:~# ');
    expect(session.execute('ip addr show').output).toContain('10.0.1.10/24');

    session.execute('ip addr add 10.0.2.20/24 dev eth0');
    expect(onHostStateChange).toHaveBeenCalled();
    expect(session.execute('ip addr show').output).toContain('10.0.2.20/24');

    session.execute('ip link set eth0 down');
    expect(session.execute('ip link show').output).toContain('DOWN');
    session.execute('ip link set eth0 up');
    expect(session.execute('ip link show').output).toContain('UP');

    session.execute('ip route add default via 10.0.2.1');
    expect(session.execute('ip route show').output).toContain('default via 10.0.2.1');

    session.execute('hostname WORKSTATION-1');
    expect(session.getPrompt()).toBe('root@WORKSTATION-1:~# ');

    const pingOut = session.execute('ping 10.0.1.1');
    expect(runPing).toHaveBeenCalledWith('pc1', '10.0.1.1', expect.any(Object));
    expect(pingOut.output).toContain('64 bytes from 10.0.1.1');

    expect(session.execute('ifconfig').output).toContain('10.0.2.20/24');
  });
});
