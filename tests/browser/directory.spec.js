import { expect, test } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { MongoClient } from 'mongodb'

test('a visitor can search, open hospital details and browse the state lists', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('link', { name: 'Find care', exact: true }).click()
  await page.getByLabel('City', { exact: true }).fill('Kenosha')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByText('AURORA MEDICAL CENTER KENOSHA', { exact: true }).click()
  await expect(page.locator('details[open] a[href^="tel:"]')).toBeVisible()
  await expect(page.locator('details[open]').getByText('CMS overall rating')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Edit hospital' })).toHaveCount(0)
  await page.goto('/#/wisconsin')
  await expect(page.getByRole('heading', { name: /\d+ hospitals/ })).toBeVisible()
  await page.goto('/#/edit/520189')
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
})

test('register, find a Kenosha hospital, edit as admin, sign out and sign back in', async ({ page }) => {
  const email = randomUUID() + '@example.test', password = randomUUID()
  await page.goto('/')
  await page.getByRole('link', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: 'Create an account' }).click()
  await page.getByLabel('First name').fill('Test')
  await page.getByLabel('Last name').fill('Reader')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await page.getByLabel('City', { exact: true }).fill('Kenosha')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByText('AURORA MEDICAL CENTER KENOSHA', { exact: true }).click()
  await expect(page.locator('details[open] a[href^="tel:"]')).toBeVisible()
  await expect(page.locator('details[open]').getByText('CMS overall rating')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Edit hospital' })).toHaveCount(0)
  const client = await MongoClient.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017')
  try { await client.db(process.env.CAREFINDER_BROWSER_DB).collection('users').updateOne({ email }, { $set: { admin: true } }) }
  finally { await client.close() }
  await page.reload()
  await page.getByText('AURORA MEDICAL CENTER KENOSHA', { exact: true }).click()
  await page.getByRole('link', { name: 'Edit hospital' }).click()
  await page.getByLabel('Telephone number').fill('5555550123')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await page.getByText('AURORA MEDICAL CENTER KENOSHA', { exact: true }).click()
  await expect(page.getByRole('link', { name: '(555) 555-0123' })).toBeVisible()
  await page.getByRole('link', { name: 'State lists' }).click()
  await page.getByLabel('State or territory').selectOption('IL')
  await page.getByRole('button', { name: 'Next' }).click()
  await expect(page.getByText('Page 2', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.getByRole('link', { name: 'Sign in' }).click()
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Find care' })).toBeVisible()
})

test('nearby search uses an opted-in device location and a ZIP in another region', async ({ page, context }) => {
  await context.grantPermissions(['geolocation'])
  await context.setGeolocation({ latitude: 42.585, longitude: -87.82 })
  await page.goto('/')
  const results = page.getByRole('region', { name: 'Nearby results' })
  await expect(results.locator('summary').first()).toContainText('WI')
  await page.getByLabel('ZIP code').fill('02115')
  await page.getByLabel('ZIP code').press('Enter')
  await expect(results.locator('summary').first()).toContainText('MA')
  await expect(page).toHaveURL(/#\/nearby$/)
  await page.getByLabel('Search radius').selectOption('50')
  await expect(results).toContainText('Within 50 miles of ZIP 02115')
  await results.locator('summary').first().click()
  await expect(results.getByText('Reported beds', { exact: true }).first()).toBeVisible()
})

test('denied location leaves ZIP search available', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'geolocation', {
    value: { getCurrentPosition: (_success, failure) => failure({ code: 1 }) }
  }))
  await page.goto('/#/nearby')
  await expect(page.getByRole('alert')).toContainText('Enter a ZIP')
  await page.getByLabel('ZIP code').fill('90210')
  await page.getByLabel('ZIP code').press('Enter')
  await expect(page.locator('summary').first()).toContainText('CA')
})

test('ZIP submission takes precedence over a pending automatic location lookup', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'geolocation', {
    value: { getCurrentPosition: success => {
      window.finishTestLocation = () => success({ coords: { latitude: 42.585, longitude: -87.82 } })
    } }
  }))
  await page.goto('/')
  await expect(page.getByRole('status')).toContainText('Finding your location')
  await page.getByLabel('ZIP code').fill('02115')
  await page.getByLabel('ZIP code').press('Enter')
  const results = page.getByRole('region', { name: 'Nearby results' })
  await expect(results).toContainText('ZIP 02115')
  await page.evaluate(() => window.finishTestLocation())
  await expect(results).toContainText('ZIP 02115')
  await expect(results.locator('summary').first()).toContainText('MA')
})
