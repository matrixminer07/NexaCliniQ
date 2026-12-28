import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()

function read(relPath) {
  return readFileSync(path.join(ROOT, relPath), 'utf8')
}

test('LandingPage preserves original cinematic intro animation, video asset, and reduced-motion support', () => {
  const landing = read('frontend/src/pages/LandingPage.tsx')
  const app = read('frontend/src/App.tsx')

  // Asset exists and is non-empty
  const videoStat = statSync(path.join(ROOT, 'frontend/public/videos/intro-hero-landscape-v2.mp4'))
  assert.ok(videoStat.size > 100_000, 'intro-hero-landscape-v2.mp4 should be a valid non-empty video asset')

  // Direct route rendering with no loading spinner or delay
  assert.match(app, /<Route path="\/" element={<LandingPage \/>} \/>/)
  assert.match(app, /<Route path="\/intro" element={<LandingPage \/>} \/>/)

  // Full-screen seamless muted looping background video
  assert.match(landing, /src="\/videos\/intro-hero-landscape-v2\.mp4"/)
  assert.match(landing, /autoPlay=\{!prefersReducedMotion\}/)
  assert.match(landing, /\bloop\b/)
  assert.match(landing, /\bmuted\b/)
  assert.match(landing, /\bplaysInline\b/)

  // Original dark navy-blue gradient overlay
  assert.match(landing, /rgba\(10,15,30,0\.78\)/)
  assert.match(landing, /rgba\(11,30,61,0\.84\)/)

  // Original tsParticles configuration: 40 particles, speed 0.9, 60 FPS limit, cyan + links
  assert.match(landing, /@tsparticles\/react/)
  assert.match(landing, /fpsLimit:\s*60/)
  assert.match(landing, /color:\s*\{\s*value:\s*'#00c2ff'\s*\}/)
  assert.match(landing, /links:\s*\{\s*color:\s*'#1a6bb5',\s*distance:\s*110,\s*enable:\s*true/)
  assert.match(landing, /move:\s*\{\s*enable:\s*!prefersReducedMotion,\s*speed:\s*0\.9/)
  assert.match(landing, /number:\s*\{\s*value:\s*40/)

  // Framer Motion entrance: opacity 0->1, y 30->0, 0.8s, easeOut
  assert.match(landing, /hidden:\s*\{\s*opacity:\s*0,\s*y:\s*30\s*\}/)
  assert.match(landing, /visible:\s*\{\s*opacity:\s*1,\s*y:\s*0\s*\}/)
  assert.match(landing, /duration:\s*0\.8,\s*ease:\s*'easeOut'/)

  // Scroll indicator, transparent backdrop-blur navbar, and reduced-motion accessibility
  assert.match(landing, /animate-bounce/)
  assert.match(landing, /backdrop-blur-md bg-\[rgba\(10,15,30,0\.72\)\]/)
  assert.match(landing, /useReducedMotion/)
})

test('LandingPage uses honest R&D financial planning copy and removes artificial marketing claims', () => {
  const landing = read('frontend/src/pages/LandingPage.tsx')
  const demoComponent = read('frontend/src/components/landing/NpvInteractiveExample.tsx')
  const demoHelper = read('frontend/src/utils/npvDemo.ts')

  // Required hero copy and actions
  assert.match(landing, /Plan your next/)
  assert.match(landing, /R&amp;D investment/)
  assert.match(
    landing,
    /Compare cash-flow scenarios, track project risks and keep a record of every revision\./
  )
  assert.match(landing, /Open workspace/)
  assert.match(landing, /See how it works/)
  assert.match(landing, /href="#how-it-works"/)
  assert.match(landing, /href:\s*'#example'/)
  assert.match(landing, /aria-label="Scroll to how it works"/)
  assert.match(landing, /<NpvInteractiveExample\s*\/>/)

  // Interactive worked USD example & honest links + creator credit
  assert.match(demoComponent, /id="example"/)
  assert.match(demoComponent, /Illustrative example · USD/)
  assert.match(demoComponent, /Illustrative example\. Changes stay on this page\./)
  assert.match(demoComponent, /https:\/\/github\.com\/matrixminer07\/NexaCliniQ/)
  assert.match(demoComponent, /View source/)
  assert.match(demoComponent, /to="\/login"/)
  assert.match(demoComponent, /Reset example/)
  assert.match(demoHelper, /10_000n/) // $100.00 outlay
  assert.match(demoHelper, /11_000n/) // $110.00 baseline inflow
  assert.match(demoHelper, /12_100n/) // $121.00 default revised inflow
  assert.match(demoHelper, /DEMO_DISCOUNT_RATE_PCT = 10/)
  assert.match(landing, /https:\/\/spandanroy\.dev/)

  // Removed unsupported content & broken links
  for (const forbidden of [
    /href="#"/,
    /href="#stats"/,
    /href="#pricing"/,
    /Scroll to stats/,
    /AI is Redefining/,
    /430\+/,
    /\$500M/,
    /\$199/,
    /Choose Plan/,
    /Ayan Roy/i,
    /Fagun Manna/i,
    /COO, MidCap Biotech/,
    /ProgressRing/,
    /react-countup/,
    /PharmaNexus/i,
  ]) {
    assert.doesNotMatch(landing, forbidden, `LandingPage should not contain ${forbidden}`)
    assert.doesNotMatch(demoComponent, forbidden, `NpvInteractiveExample should not contain ${forbidden}`)
  }
})

