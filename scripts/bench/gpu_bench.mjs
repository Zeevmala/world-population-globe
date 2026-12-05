#!/usr/bin/env node
/**
 * gpu_bench — `npm run bench:gpu`: time the render on this machine's GPU.
 *
 * The owner's decision of 2026-12-03 ("I'll measure on my PC"): the 120 k cell cap, the
 * tier-entry hitch and the night-lights toggle had never been timed on a real GPU. This
 * builds the app, serves the build on 127.0.0.1, opens it with `?bench=gpu` in a browser
 * on this machine and lets the in-page runner (`src/bench/gpuBench.ts`) drive it:
 *   1. real r8 cells around Tokyo, Delhi and Lagos at 120 k, 200 k and 300 k, orbiting 10 s
 *   2. every tier threshold crossed up and back 5 times
 *   3. the night lights toggled on and off 3 times
 * Then it prints a table, writes `evals/gpu/<date>-<renderer>.json` and prints a summary to
 * paste. Plain Node, no shell: `npm run bench:gpu` is the same command in PowerShell, cmd,
 * bash and zsh.
 *
 * Usage: node scripts/bench/gpu_bench.mjs [options]
 *   --short        every phase, shrunk (1.5 s orbits, one crossing trip, one toggle) — minutes
 *                  even on a software rasterizer
 *   --headless     headless Chromium on SwiftShader (the default on Linux without a display):
 *                  a smoke run of the harness, never a GPU measurement
 *   --headed       a visible browser window even where --headless would be the default
 *   --manual       open no browser: print the URL to open in your own browser, wait for it
 *   --vsync        keep the browser's frame-rate limit (default: lifted, so a frame's
 *                  interval is its cost, not the display's refresh)
 *   --port <n>     server port (default 4178)
 *   --no-build     serve the last bench build as it is
 *   --chunks-only  build, print the chunk sizes and the lazy-runner check, exit
 *
 * Browser, in order: Playwright's Chromium (if installed), then the installed Microsoft Edge,
 * then Google Chrome (Playwright drives both through their channels); if none starts, it
 * falls back to --manual.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { GL_FLAGS, findChromium } from '../qa/browser.mjs'
import { chunkReport, formatChunkReport } from './gpu/chunks.mjs'
import { startBenchServer } from './gpu/serve.mjs'
import { formatTable, pasteSummary, resultFileName, summarise, validateResult } from './gpu/summary.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const BASE = '/world-population-globe/'
const OUT_DIR = join(ROOT, 'node_modules', '.cache', 'gpu-bench', 'dist')
const RESULTS_DIR = join(ROOT, 'evals', 'gpu')

function parseArgs(argv) {
  const opts = { short: false, headless: null, manual: false, vsync: false, port: 4178, build: true, chunksOnly: false }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--short') opts.short = true
    else if (a === '--headless') opts.headless = true
    else if (a === '--headed') opts.headless = false
    else if (a === '--manual') opts.manual = true
    else if (a === '--vsync') opts.vsync = true
    else if (a === '--no-build') opts.build = false
    else if (a === '--chunks-only') opts.chunksOnly = true
    else if (a === '--port') opts.port = Number(argv[++i])
    else if (a.startsWith('--port=')) opts.port = Number(a.slice(7))
    else throw new Error(`unknown option ${a} (see the header of scripts/bench/gpu_bench.mjs)`)
  }
  if (!Number.isInteger(opts.port) || opts.port <= 0) throw new Error('--port needs a number')
  // Linux with no display cannot show a window: headless there unless asked otherwise.
  if (opts.headless === null) opts.headless = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY
  return opts
}

const log = (...a) => console.log('[bench:gpu]', ...a)

/** The production build (base `/world-population-globe/`), without copying `public/` — the server reads it in place. */
async function buildApp() {
  const { build } = await import('vite')
  log(`building into ${OUT_DIR}`)
  await build({
    root: ROOT,
    configFile: join(ROOT, 'vite.config.ts'),
    logLevel: 'warn',
    build: { outDir: OUT_DIR, emptyOutDir: true, copyPublicDir: false },
  })
}

/** A browser on the bench URL, or null when none could be started (→ manual). */
async function openBrowser(url, opts) {
  const { chromium } = await import('playwright-core')
  const errors = (page) => {
    page.on('pageerror', (e) => log('page error:', e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') log('console error:', m.text())
      else if (m.text().startsWith('[gpu-bench] ')) log(m.text().slice(12))
    })
  }
  if (opts.headless) {
    const browser = await chromium.launch({ executablePath: findChromium(), args: GL_FLAGS, headless: true })
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
    const page = await context.newPage()
    errors(page)
    await page.goto(url)
    return { browser, page, launch: 'playwright-headless', name: 'Chromium (headless, SwiftShader)' }
  }
  const args = ['--start-maximized', '--ignore-gpu-blocklist', ...(opts.vsync ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit'])]
  const tries = [
    ['Playwright Chromium', () => ({ executablePath: findChromium() })],
    ['Microsoft Edge', () => ({ channel: 'msedge' })],
    ['Google Chrome', () => ({ channel: 'chrome' })],
  ]
  for (const [name, how] of tries) {
    try {
      const browser = await chromium.launch({ ...how(), args, headless: false })
      const context = await browser.newContext({ viewport: null })
      const page = await context.newPage()
      errors(page)
      await page.goto(url)
      return { browser, page, launch: 'playwright-headed', name }
    } catch (e) {
      log(`${name}: not started (${String(e instanceof Error ? e.message : e).split('\n')[0]})`)
    }
  }
  return null
}

function uniquePath(dir, name) {
  let file = join(dir, name)
  for (let n = 2; existsSync(file); n++) file = join(dir, name.replace(/\.json$/, `-${n}.json`))
  return file
}

const today = () => {
  const d = new Date()
  const p = (v) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.build) await buildApp()
  if (!existsSync(join(OUT_DIR, 'index.html'))) throw new Error(`no bench build at ${OUT_DIR}: run without --no-build`)
  const chunks = chunkReport(OUT_DIR)
  console.log(formatChunkReport(chunks))
  if (!chunks.ok) throw new Error('the bench runner is not confined to a lazy chunk')
  if (opts.chunksOnly) return

  let deliver
  const result = new Promise((r) => (deliver = r))
  const server = await startBenchServer({ port: opts.port, base: BASE, roots: [OUT_DIR, join(ROOT, 'public')], onResult: (b) => deliver(b) })
  const url = `${server.url}?bench=gpu${opts.short ? '&short=1' : ''}`
  let browser = null
  const cleanup = async () => {
    if (browser) await browser.close().catch(() => {})
    await server.close()
  }
  process.once('SIGINT', () => {
    log('interrupted')
    void cleanup().then(() => process.exit(130))
  })

  try {
    let launch = 'manual'
    let frameRateLimit = 'browser-default'
    const opened = opts.manual ? null : await openBrowser(url, opts)
    if (opened) {
      browser = opened.browser
      launch = opened.launch
      if (launch === 'playwright-headed' && !opts.vsync) frameRateLimit = 'off'
      log(`running in ${opened.name}${opts.short ? ' (short)' : ''} — leave the window alone until it finishes`)
      opened.page.on('close', () => deliver({ error: 'the browser page was closed before the bench finished' }))
    } else {
      log(`open this URL in your browser and leave the tab in front until it finishes:\n\n    ${url}\n`)
    }
    const budget = (opts.short ? 30 : 60) * 60_000
    const timer = setTimeout(() => deliver({ error: `no result within ${budget / 60_000} min` }), budget)
    const payload = await result
    clearTimeout(timer)
    if (payload.error) throw new Error(payload.error)

    const summary = summarise(payload, { date: today(), launch, frameRateLimit })
    const problems = validateResult(summary)
    if (problems.length) throw new Error(`the result does not match the schema:\n  ${problems.join('\n  ')}`)
    console.log(`\n${formatTable(summary)}\n`)
    mkdirSync(RESULTS_DIR, { recursive: true })
    const file = uniquePath(RESULTS_DIR, resultFileName(summary))
    writeFileSync(file, JSON.stringify(summary, null, 2) + '\n')
    log(`wrote ${file.slice(ROOT.length + 1).split('\\').join('/')}`)
    console.log('\n--- paste from here ---\n')
    console.log(pasteSummary(summary))
    console.log('\n--- to here ---')
  } finally {
    await cleanup()
  }
}

main().catch((e) => {
  console.error('[bench:gpu] failed:', e instanceof Error ? e.message : e)
  process.exit(1)
})
