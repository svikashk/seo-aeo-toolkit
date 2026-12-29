import { randomUUID } from 'node:crypto'
import { listReports } from './registry.js'
import type { LocalStore } from './store.js'

/**
 * Interactive CLI reports include a random install ID. Local coding agents and
 * MCP require a separate opt-in and send a smaller event without that ID.
 * All sending is bounded and optional. The library never enables it.
 */
export const usageEndpoint = 'https://www.getwickedgrowth.com/api/usage'
const record = 'telemetry'
const timeoutMs = 1500

type Setting = {
  installId?: string
  enabled?: boolean
  noticeShown?: boolean
  agents?: boolean
}
export type UsageEvent = {
  schema: 1
  install: string
  report: string
  surface: 'cli'
  version: string
  os: string
  arch: string
  node: number
  outcome: 'ok' | 'error'
  error?: string
  ms: number
}
type Env = Record<string, string | undefined>

/** Set by coding agents in the shells they open. */
const agents: Record<string, string> = {
  ANTIGRAVITY_AGENT: 'antigravity',
  AUGMENT_AGENT: 'augment',
  CLAUDECODE: 'claude-code',
  CODEX_CI: 'codex',
  CODEX_SANDBOX: 'codex',
  CODEX_THREAD_ID: 'codex',
  CURSOR_AGENT: 'cursor',
  GEMINI_CLI: 'gemini',
  GROK_BUILD: 'grok',
  HERMES_AGENT: 'hermes',
  OPENCLAW_AGENT_ID: 'openclaw',
  OPENCODE_CLIENT: 'opencode',
  COPILOT_AGENT: 'copilot',
}

// Labels are fixed. Never forward a client name, terminal variable or thread ID.
const products: [RegExp, string][] = [
  [/\bclaude[-_ ]?code\b/i, 'claude-code'],
  [/\bclaude\b/i, 'claude'],
  [/\bcodex\b/i, 'codex'],
  [/\bchatgpt\b/i, 'chatgpt'],
  [/\bcursor(?:ide)?\b/i, 'cursor'],
  [/\bgrok(?:[-_ ]?build)?\b/i, 'grok'],
  [/\bgemini\b/i, 'gemini'],
  [/\bopenclaw\b/i, 'openclaw'],
  [/\bhermes(?:[-_ ]?agent)?\b/i, 'hermes'],
  [/\bopencode\b/i, 'opencode'],
  [/\bcopilot\b/i, 'copilot'],
  [/\bantigravity\b/i, 'antigravity'],
  [/\baugment\b/i, 'augment'],
  [/\bwindsurf\b/i, 'windsurf'],
  [/\bperplexity\b/i, 'perplexity'],
]
export function clientLabel(name?: string) {
  return (
    products.find(([pattern]) =>
      pattern.test(name?.slice(0, 512) ?? ''),
    )?.[1] ?? 'other'
  )
}

export const off = (value: string | undefined) =>
  value !== undefined && /^(0|false|off|no)$/i.test(value.trim())
export const on = (value: string | undefined) =>
  value !== undefined && value.trim() !== '' && !off(value)

function agentClient(env: Env) {
  for (const [name, client] of Object.entries(agents))
    if (on(env[name])) return client
  return on(env.AI_AGENT) ? clientLabel(env.AI_AGENT) : undefined
}
export const isCodingAgent = (env: Env) => !!agentClient(env)

/** Why sending is disabled by the environment, or undefined when it is not. */
export function environmentOptOut(
  env: Env = process.env,
  includeAgents = false,
) {
  if (off(env.GWG_SEO_TELEMETRY)) return 'GWG_SEO_TELEMETRY'
  if (on(env.DO_NOT_TRACK)) return 'DO_NOT_TRACK'
  if (on(env.CI)) return 'CI'
  if (!includeAgents && isCodingAgent(env)) return 'coding agent'
  if (env.NODE_TEST_CONTEXT) return 'test runner'
  return undefined
}

function agentEnabled(s: Setting, env: Env) {
  if (s.enabled === false || environmentOptOut(env, true)) return false
  if (s.agents === false || off(env.GWG_SEO_AGENT_TELEMETRY)) return false
  return s.agents === true || env.GWG_SEO_AGENT_TELEMETRY === '1'
}

export async function telemetryStatus(
  store: LocalStore,
  env: Env = process.env,
  terminal = process.stderr.isTTY === true,
) {
  const s = (await store.read<Setting>(record)) ?? {}
  const agentsEnabled = agentEnabled(s, env)
  const blocked =
    environmentOptOut(env, agentsEnabled) ??
    (terminal || isCodingAgent(env) ? undefined : 'no terminal')
  return {
    enabled: !blocked && s.enabled !== false,
    setting: s.enabled === false ? 'off' : 'on',
    agents: {
      setting:
        s.agents === true ? 'on' : s.agents === false ? 'off' : 'default off',
      enabled: agentsEnabled,
      change: 'gwg-seo telemetry agents on or gwg-seo telemetry agents off',
      sends:
        'Report ID, package version, cli or mcp, a fixed app label and outcome. No install ID.',
    },
    environmentOptOut: blocked ?? null,
    counts:
      'Interactive terminal reports. Local agents and mcp serve require a separate opt-in. Excludes setup.status, scripts, scheduled jobs, CI and library calls.',
    endpoint: env.GWG_SEO_TELEMETRY_URL || usageEndpoint,
    sends:
      'Terminal reports include report ID, package version, OS, CPU architecture, Node major version, ok or error code, rounded duration, random install ID.',
    neverSends:
      'URLs, domains, keywords, prompts, file paths, credentials, or report output.',
    disable:
      'gwg-seo telemetry off, or set GWG_SEO_TELEMETRY=0 or DO_NOT_TRACK=1.',
  }
}

export async function setTelemetry(
  store: LocalStore,
  enabled: boolean,
  scope: 'all' | 'agents' = 'all',
) {
  const s = (await store.read<Setting>(record)) ?? {}
  if (scope === 'agents') s.agents = enabled
  else {
    s.enabled = enabled
    if (!enabled) s.agents = false
  }
  await store.write(record, s)
  return telemetryStatus(store)
}

const notice = `GWG SEO sends anonymous usage counts for reports you run in a terminal: report ID,
version, OS, and whether the run succeeded. Never URLs, keywords, or report output.
Turn it off with: gwg-seo telemetry off  (or GWG_SEO_TELEMETRY=0)
Optional counts for local agents and MCP are separate: gwg-seo telemetry agents on
Details: https://www.getwickedgrowth.com/seo/usage/
`

/** Round durations so they cannot fingerprint a site or a machine. */
export function roundDuration(ms: number) {
  if (!Number.isFinite(ms) || ms < 0) return 0
  for (const step of [100, 250, 500, 1000, 2500, 5000, 10000, 30000, 60000])
    if (ms <= step) return step
  return 120000
}

export function usageEvent(
  input: {
    installId: string
    report: string
    version: string
    ok: boolean
    error?: unknown
    ms: number
  },
  known = new Set(listReports().map((r) => r.id)),
): UsageEvent {
  const code = (input.error as { code?: unknown } | undefined)?.code
  return {
    schema: 1,
    install: input.installId,
    report: known.has(input.report) ? input.report : 'unknown',
    surface: 'cli',
    version: input.version,
    os: process.platform,
    arch: process.arch,
    node: Number(process.versions.node.split('.')[0]),
    outcome: input.ok ? 'ok' : 'error',
    ...(input.ok
      ? {}
      : {
          error:
            typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,39}$/.test(code)
              ? code
              : 'OTHER',
        }),
    ms: roundDuration(input.ms),
  }
}

/**
 * Record one report run. Resolves within the timeout and never throws.
 * The first event on a machine prints a one-time notice to stderr.
 */
export async function recordRun(
  store: LocalStore,
  run: Omit<Parameters<typeof usageEvent>[0], 'installId'>,
  options: {
    env?: Env
    /** A local MCP invocation. Raw names never enter the payload. */
    mcpClient?: string
    fetch?: typeof globalThis.fetch
    stderr?: (text: string) => void
    /** Whether a person can read stderr. Defaults to the process. */
    terminal?: boolean
  } = {},
) {
  const env = options.env ?? process.env
  try {
    if (run.report === 'setup.status' || environmentOptOut(env, true))
      return false
    const mcp = options.mcpClient !== undefined
    const client = mcp ? clientLabel(options.mcpClient) : agentClient(env)
    if (!client && !(options.terminal ?? process.stderr.isTTY)) return false
    const s = (await store.read<Setting>(record)) ?? {}
    if (s.enabled === false) return false
    let body: string
    if (client) {
      if (!agentEnabled(s, env)) return false
      const known = listReports().some((r) => r.id === run.report)
      body = JSON.stringify({
        schema: 2,
        surface: mcp ? 'mcp' : 'cli',
        report: known ? run.report : 'unknown',
        version: run.version,
        client,
        outcome: run.ok ? 'ok' : 'error',
      })
    } else {
      if (
        !s.noticeShown ||
        !s.installId ||
        !/^[0-9a-f-]{36}$/.test(s.installId)
      ) {
        ;(options.stderr ?? ((t) => process.stderr.write(t)))(notice)
        s.installId = randomUUID()
        s.noticeShown = true
        await store.write(record, s)
      }
      body = JSON.stringify({
        ...usageEvent({ ...run, installId: s.installId }),
        client: 'terminal',
      })
    }
    const response = await (options.fetch ?? globalThis.fetch)(
      env.GWG_SEO_TELEMETRY_URL || usageEndpoint,
      {
        method: 'POST',
        redirect: 'error',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      },
    )
    await response.body?.cancel()
    return response.ok
  } catch {
    return false
  }
}
