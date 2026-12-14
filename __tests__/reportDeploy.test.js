import {describe, it, expect, beforeEach, afterEach} from 'vitest'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const SCRIPT = path.join(process.cwd(), 'scripts', 'report-deploy.sh')
const URL = 'https://uptime.example.test/api/v1/heartbeat/TOKEN'

let bin
let callLog

/**
 * Put a fake `curl` first on PATH. It appends its arguments to a log file
 * and exits with FAKE_CURL_EXIT, so the tests see exactly which heartbeat
 * URL the script hits without touching the network.
 */
beforeEach(() => {
	bin = fs.mkdtempSync(path.join(os.tmpdir(), 'wxyc-report-deploy-'))
	callLog = path.join(bin, 'calls.log')
	fs.writeFileSync(
		path.join(bin, 'curl'),
		'#!/bin/sh\necho "$@" >> "$CALL_LOG"\nexit "${FAKE_CURL_EXIT:-0}"\n',
		{mode: 0o755}
	)
})

afterEach(() => {
	fs.rmSync(bin, {recursive: true, force: true})
})

function run({build, deploy, url = URL, curlExit = 0}) {
	const env = {
		PATH: `${bin}:${process.env.PATH}`,
		CALL_LOG: callLog,
		FAKE_CURL_EXIT: String(curlExit),
		BUILD_RESULT: build,
		DEPLOY_RESULT: deploy,
	}
	// null means the secret is unset (undefined would take the default).
	if (url !== null) env.BETTERSTACK_DEPLOY_HEARTBEAT_URL = url
	const result = spawnSync('bash', [SCRIPT], {env, encoding: 'utf8'})
	const calls = fs.existsSync(callLog)
		? fs.readFileSync(callLog, 'utf8').trim().split('\n')
		: []
	return {...result, calls}
}

/** The last argument of each curl call is the URL it requested. */
const targets = (calls) => calls.map((line) => line.split(' ').pop())

/**
 * WXYC/website#287: an eight-day deploy outage (#285) went unnoticed. The
 * deploy workflow now reports every main run to a Better Stack heartbeat:
 * /fail when the build or deploy failed, the plain URL when the site
 * shipped, and nothing for runs that were cancelled or skipped, so the
 * heartbeat only ever hears about runs that finished.
 */
describe('report-deploy.sh', () => {
	it.each([
		['the site shipped', 'success', 'success', [URL]],
		['the build failed', 'failure', 'skipped', [`${URL}/fail`]],
		['the deploy failed', 'success', 'failure', [`${URL}/fail`]],
		['a failure beats a cancel', 'failure', 'cancelled', [`${URL}/fail`]],
		['the build was cancelled', 'cancelled', 'skipped', []],
		['the deploy was cancelled', 'success', 'cancelled', []],
		['the deploy was skipped', 'success', 'skipped', []],
	])('%s: build=%s deploy=%s', (_, build, deploy, expected) => {
		const {status, calls} = run({build, deploy})

		expect(status).toBe(0)
		expect(targets(calls)).toEqual(expected)
	})

	it('does not double the slash when the URL ends in one', () => {
		const {calls} = run({build: 'failure', deploy: 'skipped', url: `${URL}/`})

		expect(targets(calls)).toEqual([`${URL}/fail`])
	})

	it('warns and succeeds when the heartbeat secret is not set', () => {
		const {status, stdout, calls} = run({
			build: 'failure',
			deploy: 'skipped',
			url: null,
		})

		expect(status).toBe(0)
		expect(stdout).toMatch(/^::warning::.*BETTERSTACK_DEPLOY_HEARTBEAT_URL/m)
		expect(calls).toEqual([])
	})

	it('fails loudly when the heartbeat cannot be reached', () => {
		const {status, calls} = run({
			build: 'success',
			deploy: 'success',
			curlExit: 22,
		})

		expect(calls).toHaveLength(1)
		expect(status).not.toBe(0)
	})

	it('never prints the heartbeat URL, which is a secret', () => {
		const {stdout, stderr} = run({build: 'failure', deploy: 'skipped'})

		expect(stdout + stderr).not.toContain('TOKEN')
	})
})
