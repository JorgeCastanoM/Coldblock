import test from 'node:test'
import assert from 'node:assert/strict'
import { SECTIONS, canAccessSection, sectionsFromToken, usernameFromToken } from './sections.js'

function fakeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.sig`
}

test('legacy token without sections never grants restricted monthly_report', () => {
  const legacyToken = fakeJwt({ sub: 'someone@coldblock.ca' })
  const sections = sectionsFromToken(legacyToken)
  assert.ok(sections.includes('overview'))
  assert.ok(!sections.includes('monthly_report'))
  const monthlySection = SECTIONS.find((s) => s.key === 'monthly_report')
  assert.equal(canAccessSection(new Set(sections), monthlySection), false)
})

test('authorized user with existing pre-deploy token sees monthly_report without re-login', () => {
  const preDeployToken = fakeJwt({
    sub: 'jcastano@coldblock.ca',
    sections: ['overview', 'deals', 'team', 'pipeline', 'tasks'],
  })
  const sections = sectionsFromToken(preDeployToken)
  const monthlySection = SECTIONS.find((s) => s.key === 'monthly_report')
  assert.equal(canAccessSection(new Set(sections), monthlySection), true)
  assert.equal(usernameFromToken(preDeployToken), 'jcastano@coldblock.ca')
})

test('unauthorized user never sees monthly_report even if listed in token sections', () => {
  const token = fakeJwt({
    sub: 'kmoffatt@coldblock.ca',
    sections: ['overview', 'deals', 'monthly_report'],
  })
  const sections = sectionsFromToken(token)
  const monthlySection = SECTIONS.find((s) => s.key === 'monthly_report')
  assert.equal(canAccessSection(new Set(sections), monthlySection), false)
})
