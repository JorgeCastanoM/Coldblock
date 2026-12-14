import test from 'node:test'
import assert from 'node:assert/strict'
import { SECTIONS, canAccessSection, sectionsFromToken, usernameFromToken } from './sections.js'

function fakeJwt(payload) {
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  return `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode(payload)}.sig`
}

test('legacy token without sections never grants restricted sections', () => {
  const legacyToken = fakeJwt({ sub: 'someone@coldblock.ca' })
  const sections = sectionsFromToken(legacyToken)
  assert.ok(sections.includes('overview'))
  assert.ok(!sections.includes('monthly_report'))
  assert.ok(!sections.includes('qualified_opportunities'))
  assert.ok(!sections.includes('post_sale'))
  const monthlySection = SECTIONS.find((s) => s.key === 'monthly_report')
  const qualifiedSection = SECTIONS.find((s) => s.key === 'qualified_opportunities')
  const postSaleSection = SECTIONS.find((s) => s.key === 'post_sale')
  assert.equal(canAccessSection(new Set(sections), monthlySection), false)
  assert.equal(canAccessSection(new Set(sections), qualifiedSection), false)
  assert.equal(canAccessSection(new Set(sections), postSaleSection), false)
})

test('authorized user with existing pre-deploy token sees restricted tabs without re-login', () => {
  const preDeployToken = fakeJwt({
    sub: 'jcastano@coldblock.ca',
    sections: ['overview', 'deals', 'team', 'pipeline', 'tasks'],
  })
  const sections = sectionsFromToken(preDeployToken)
  const monthlySection = SECTIONS.find((s) => s.key === 'monthly_report')
  const qualifiedSection = SECTIONS.find((s) => s.key === 'qualified_opportunities')
  const postSaleSection = SECTIONS.find((s) => s.key === 'post_sale')
  assert.equal(canAccessSection(new Set(sections), monthlySection), true)
  assert.equal(canAccessSection(new Set(sections), qualifiedSection), true)
  assert.equal(canAccessSection(new Set(sections), postSaleSection), true)
  assert.equal(usernameFromToken(preDeployToken), 'jcastano@coldblock.ca')
})

test('unauthorized user never sees restricted tabs even with pipeline or restricted claims', () => {
  const token = fakeJwt({
    sub: 'kmoffatt@coldblock.ca',
    sections: ['overview', 'deals', 'pipeline', 'post_sale', 'monthly_report', 'qualified_opportunities'],
  })
  const sections = sectionsFromToken(token)
  const monthlySection = SECTIONS.find((s) => s.key === 'monthly_report')
  const qualifiedSection = SECTIONS.find((s) => s.key === 'qualified_opportunities')
  const postSaleSection = SECTIONS.find((s) => s.key === 'post_sale')
  assert.equal(canAccessSection(new Set(sections), monthlySection), false)
  assert.equal(canAccessSection(new Set(sections), qualifiedSection), false)
  assert.equal(canAccessSection(new Set(sections), postSaleSection), false)
})
