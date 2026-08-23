/**
 * Which interfaces the gateway listens on (D-27, D-41).
 *
 * The whole of D-41 lives here. "Starts with no credentials" (D-36) is safe only
 * because an unauthenticated Cleopatra is reachable exclusively from the machine
 * she runs on — the same trust level `cleo secret set` already assumes. So the bind
 * set is a function of whether a password exists, and nothing else can widen it.
 *
 * `0.0.0.0` is unreachable from this function by construction. Binding it would
 * also make the UI work from the owner's phone, which is exactly why that mistake
 * survives casual testing: it looks identical from the phone, and additionally
 * exposes the UI to every network the machine ever joins.
 */

export const LOOPBACK = '127.0.0.1';

export interface BindInputs {
  hasPassword: boolean;
  tailscaleEnabled: boolean;
  tailscaleIp: string | null;
}

export interface BindPlan {
  addresses: string[];
  tailscaleRefused: boolean;
  reason: string;
  health: 'green' | 'amber';
}

export function resolveBindAddresses(inputs: BindInputs): BindPlan {
  if (!inputs.hasPassword) {
    return {
      addresses: [LOOPBACK],
      tailscaleRefused: inputs.tailscaleEnabled,
      reason: 'No UI password set — binding loopback only and refusing the tailnet (D-41).',
      health: 'amber',
    };
  }

  if (!inputs.tailscaleEnabled) {
    return {
      addresses: [LOOPBACK],
      tailscaleRefused: false,
      reason: 'Remote access is off.',
      health: 'green',
    };
  }

  if (!inputs.tailscaleIp) {
    return {
      addresses: [LOOPBACK],
      tailscaleRefused: true,
      reason: 'Remote access is on but no Tailscale interface was found.',
      health: 'green',
    };
  }

  return {
    addresses: [LOOPBACK, inputs.tailscaleIp],
    tailscaleRefused: false,
    reason: 'Loopback and Tailscale.',
    health: 'green',
  };
}

/**
 * Finds the Tailscale address by CGNAT range rather than by interface name, which
 * is not stable on Windows (tech-stack §11 flagged this as unverified).
 */
export function findTailscaleIp(interfaces: Record<string, { address: string; family: string }[] | undefined>): string | null {
  for (const addrs of Object.values(interfaces)) {
    for (const addr of addrs ?? []) {
      if (addr.family !== 'IPv4') continue;
      const [a = 0, b = 0] = addr.address.split('.').map(Number);
      // 100.64.0.0/10 — the CGNAT block Tailscale allocates from.
      if (a === 100 && b >= 64 && b <= 127) return addr.address;
    }
  }
  return null;
}
