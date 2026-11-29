/**
 * pythonRunner.js
 * ---------------
 * Shared utility: spawns a Python child process, collects its stdout,
 * and resolves with parsed JSON.  All services call this instead of
 * managing child_process directly.
 *
 * PYTHON_CMD is read from the environment (.env via dotenv in server.js).
 * Default: 'python' on Windows, 'python3' on Mac/Linux.
 */

import { spawn }    from 'child_process'
import { existsSync } from 'fs'
import { fileURLToPath } from 'url'
import { dirname, join } from 'path'

const _dir = dirname(fileURLToPath(import.meta.url))
// Resolve the .venv Python three levels up from services/ → Market Data/.venv
const _venvPy = process.platform === 'win32'
  ? join(_dir, '../../../.venv/Scripts/python.exe')
  : join(_dir, '../../../.venv/bin/python')

const PYTHON = process.env.PYTHON_CMD
  ?? (existsSync(_venvPy) ? _venvPy : (process.platform === 'win32' ? 'python' : 'python3'))

/**
 * @param {string}   scriptPath  Absolute path to the .py file
 * @param {string[]} args        Command-line arguments passed to the script
 * @param {number}   timeout     Process timeout in ms (default 60 s)
 * @returns {Promise<any>}       Parsed JSON from the script's stdout
 */
export function runPython(scriptPath, args = [], timeout = 60_000) {
  return new Promise((resolve, reject) => {
    const py = spawn(PYTHON, [scriptPath, ...args], { timeout })
    let stdout = ''
    let stderr = ''

    py.stdout.on('data', (chunk) => { stdout += chunk })
    py.stderr.on('data', (chunk) => { stderr += chunk })

    py.on('close', (code) => {
      if (code === null)
        return reject(new Error(`Python script timed out after ${timeout / 1000}s and was killed`))
      if (code !== 0)
        return reject(new Error(stderr.trim() || `Python exited with code ${code}`))
      try {
        resolve(JSON.parse(stdout))
      } catch {
        reject(new Error(`JSON parse failed. stdout: ${stdout.slice(0, 300)}`))
      }
    })

    py.on('error', (err) => {
      if (err.code === 'ENOENT')
        reject(new Error(`"${PYTHON}" not found — install Python then run: pip install yfinance`))
      else
        reject(err)
    })
  })
}

/**
 * Long-running variant for background jobs (e.g. the full-universe fetch).
 *
 * Identical to runPython but additionally parses progress lines the script
 * emits on stderr in the form `PROGRESS <done> <total>` and forwards them to
 * the optional onProgress callback. The final parsed JSON still comes from
 * stdout at exit.
 *
 * @param {string}   scriptPath  Absolute path to the .py file
 * @param {string[]} args        Command-line arguments
 * @param {object}   opts
 * @param {number}   opts.timeout      Process timeout in ms (default 45 min)
 * @param {(p:{done:number,total:number})=>void} opts.onProgress  progress callback
 * @returns {Promise<any>}       Parsed JSON from the script's stdout
 */
export function runPythonBackground(scriptPath, args = [], { timeout = 2_700_000, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    const py = spawn(PYTHON, [scriptPath, ...args], { timeout })
    let stdout = ''
    let stderr = ''
    let stderrTail = ''  // buffer partial lines across chunks for PROGRESS parsing

    py.stdout.on('data', (chunk) => { stdout += chunk })

    py.stderr.on('data', (chunk) => {
      stderr += chunk
      stderrTail += chunk
      const lines = stderrTail.split('\n')
      stderrTail = lines.pop() ?? ''  // keep the last, possibly-incomplete line
      for (const line of lines) {
        const m = /^PROGRESS\s+(\d+)\s+(\d+)/.exec(line.trim())
        if (m && typeof onProgress === 'function') {
          onProgress({ done: Number(m[1]), total: Number(m[2]) })
        }
      }
    })

    py.on('close', (code) => {
      if (code === null)
        return reject(new Error(`Python script timed out after ${timeout / 1000}s and was killed`))
      if (code !== 0)
        return reject(new Error(stderr.trim().slice(-500) || `Python exited with code ${code}`))
      try {
        resolve(JSON.parse(stdout))
      } catch {
        reject(new Error(`JSON parse failed. stdout: ${stdout.slice(0, 300)}`))
      }
    })

    py.on('error', (err) => {
      if (err.code === 'ENOENT')
        reject(new Error(`"${PYTHON}" not found — install Python then run: pip install yfinance`))
      else
        reject(err)
    })
  })
}
