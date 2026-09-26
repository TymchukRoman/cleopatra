/**
 * Slash commands, dispatched before the model (Blueprint §2, Concerns §16).
 *
 * These are deterministic, injection-proof, and — the point — they still work when
 * the model endpoint is down. `/killswitch` in particular must work when everything
 * else is broken, which is why a throwing handler still returns a reply here rather
 * than propagating.
 */

/**
 * `reply` sends a later message to the chat that asked, for a command whose
 * answer comes after it has returned (/run, round 3).
 */
export type CommandHandler = (args: string[], raw: string, reply?: (text: string) => Promise<void>) => Promise<string>;

interface Command {
  name: string;
  description: string;
  handler: CommandHandler;
}

export class CommandRouter {
  private readonly commands = new Map<string, Command>();

  register(name: string, description: string, handler: CommandHandler): void {
    this.commands.set(name, { name, description, handler });
  }

  isCommand(text: string): boolean {
    return text.trimStart().startsWith('/');
  }

  list(): { name: string; description: string }[] {
    return [...this.commands.values()].map(({ name, description }) => ({ name, description }));
  }

  async dispatch(text: string, reply?: (text: string) => Promise<void>): Promise<string> {
    const trimmed = text.trim();
    const [head = '', ...args] = trimmed.split(/\s+/);

    // Telegram appends @botname in groups; Discord does not. Strip either way.
    const name = head.replace(/^\//, '').split('@')[0] ?? '';
    const command = this.commands.get(name);

    if (!command) {
      const known = this.list().map((c) => `/${c.name}`).join(', ');
      return `Unknown command: /${name}${known ? `\nAvailable: ${known}` : ''}`;
    }

    try {
      return await command.handler(args, trimmed, reply);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return `/${name} failed: ${message}`;
    }
  }
}
