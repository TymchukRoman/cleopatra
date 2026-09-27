import { spawn } from 'node:child_process';
import type { CapabilityState } from '@cleo/shared';

/**
 * Places a message can go that are not conversations (ledger #156, #159).
 *
 * Every proactive message needed Telegram or Discord, so being told anything at
 * all required a third-party chat app in the path — on a product whose entire
 * argument is that your own machine is enough.
 *
 * ## Why these are sinks and not channels
 *
 * A `ChannelAdapter` is two-way: it starts, it listens, it routes inbound
 * messages through the gate. Neither of these can listen, and pretending
 * otherwise would mean implementing `start`, `onDecision` and `resolveCard` as
 * lies.
 *
 * The precedent is D-23's voice: she can speak and cannot hear, and saying so
 * plainly is better than a half-implemented microphone. A sink is the same
 * shape — output only, and honest about it.
 *
 * ## Neither is an automatic outbound event
 *
 * D-61 declined fire-on-completion webhooks, and the reasoning holds: a
 * standing channel carrying run output, on by default, gated by nothing. These
 * are neither on by default nor per-task — they carry exactly what the notifier
 * already sends to Telegram, to a destination the owner configured once.
 */

export interface Sink {
  readonly id: string;
  readonly label: string;
  capability(): CapabilityState;
  /** Never throws. A sink that fails must not stop the others (see notifier). */
  send(text: string): Promise<boolean>;
}

/**
 * A Windows toast, from the machine she is already running on (ledger #156).
 *
 * She *is* a Windows service on the owner's desktop, so the obvious place to be
 * told something is the desktop — no account, no token, no third party, and it
 * works when the network does not.
 *
 * ## `child_process` only (D-26)
 *
 * A command line and nothing else. No GUI automation, no synthetic clicks, no
 * UIAutomation — the invariant is absolute and this obeys it by being one
 * `powershell` invocation with the text passed on stdin rather than in the
 * command, so a message containing a quote cannot become a command.
 */
export class DesktopSink implements Sink {
  readonly id = 'desktop';
  readonly label = 'Desktop notifications';

  constructor(
    private readonly enabled: () => boolean,
    private readonly platform: string = process.platform,
  ) {}

  capability(): CapabilityState {
    if (this.platform !== 'win32') {
      return { status: 'unconfigured', needs: ['windows'] };
    }
    if (!this.enabled()) return { status: 'unconfigured', needs: ['desktop.enabled'] };
    return { status: 'ready' };
  }

  async send(text: string): Promise<boolean> {
    if (this.capability().status !== 'ready') return false;

    /**
     * The message arrives on stdin, never in the command line.
     *
     * Interpolating notification text into a PowerShell command is command
     * injection with extra steps: the text is model output and owner data, and
     * a single quote in it would be enough. Read from the pipe and the shell
     * never parses it.
     */
    const script = [
      '$ErrorActionPreference = "Stop"',
      '$text = [Console]::In.ReadToEnd()',
      '[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications,'
        + ' ContentType = WindowsRuntime] | Out-Null',
      '$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent(',
      '  [Windows.UI.Notifications.ToastTemplateType]::ToastText02)',
      '$nodes = $xml.GetElementsByTagName("text")',
      '$nodes.Item(0).AppendChild($xml.CreateTextNode("Cleopatra")) | Out-Null',
      '$nodes.Item(1).AppendChild($xml.CreateTextNode($text)) | Out-Null',
      '$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)',
      '[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier(',
      '  "Cleopatra").Show($toast)',
    ].join('; ');

    return new Promise<boolean>((resolve) => {
      const child = spawn('powershell', [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script,
      ], {
        // No console window, ever (D-54). The whole point is a quiet toast.
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'ignore'],
      });

      child.on('error', () => resolve(false));
      child.on('exit', (code) => resolve(code === 0));

      // Bounded: a toast body is two lines, and anything longer is truncated by
      // Windows anyway.
      child.stdin.end(text.slice(0, 400));
    });
  }
}

/**
 * Slack, as an outbound sink (ledger #159).
 *
 * The adapter design anticipates Slack, Signal and WhatsApp, and for anyone
 * whose life runs in one of those she was simply unreachable there. A full
 * two-way Slack channel is a socket connection and an app manifest; an incoming
 * webhook is a URL the owner pastes, and it carries everything the notifier
 * already sends.
 *
 * Output only, and named that way rather than pretending to be a channel: you
 * cannot talk back to her from Slack, and a half-channel that looks like a
 * conversation would be worse than an honest one-way sink.
 */
export class SlackSink implements Sink {
  readonly id = 'slack';
  readonly label = 'Slack';

  constructor(
    private readonly webhookUrl: () => string | null,
    private readonly doFetch: typeof fetch = fetch,
  ) {}

  capability(): CapabilityState {
    const url = this.webhookUrl();
    if (!url) return { status: 'unconfigured', needs: ['slack.webhook'] };
    // A pasted URL that is not Slack's is a message going somewhere else
    // entirely, and finding that out from a notification is too late.
    if (!/^https:\/\/hooks\.slack\.com\//.test(url)) {
      return { status: 'degraded', reason: 'That is not a Slack incoming-webhook address.' };
    }
    return { status: 'ready' };
  }

  async send(text: string): Promise<boolean> {
    if (this.capability().status !== 'ready') return false;

    try {
      const res = await this.doFetch(this.webhookUrl()!, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: text.slice(0, 3000) }),
        // Not followed (D-69): a webhook that redirects is one posting the
        // owner's notifications somewhere they did not configure.
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      return res.ok;
    } catch {
      return false;
    }
  }
}
