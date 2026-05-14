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

import { spawn } from 'child_process'

const PYTHON = process.env.PYTHON_CMD
  ?? (process.platform === 'win32' ? 'python' : 'python3')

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
