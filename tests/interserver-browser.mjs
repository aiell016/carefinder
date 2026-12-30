import {chromium, expect} from '@playwright/test'
import assert from 'node:assert/strict'

const browser = await chromium.launch({executablePath: process.env.CHROME_BIN})
const origin = 'http://127.0.0.1:8081'
try {
  for (const width of [1366,390]) {
    const context = await browser.newContext({viewport:{width,height:850}, permissions:['geolocation'],
      geolocation:{latitude:42.585,longitude:-87.82}})
    const page = await context.newPage()
    await page.route('**/*',route=>new URL(route.request().url()).origin===origin ? route.continue() : route.abort())
    const problems=[]
    page.on('pageerror',e=>problems.push(e.name))
    page.on('response',r=>{if(r.status()>=500)problems.push(r.status())})
    await page.goto(origin + '/#/nearby')
    const result = page.getByRole('region',{name:'Nearby results'}).locator('summary').first()
    await expect(result).toContainText('WI')
    await page.getByLabel('ZIP code').fill('02115')
    await page.getByLabel('ZIP code').press('Enter')
    await expect(result).toContainText('MA')
    await page.getByRole('link',{name:'Find care',exact:true}).click()
    await page.getByLabel('City',{exact:true}).fill('Kenosha')
    await page.getByRole('button',{name:'Search',exact:true}).click()
    await page.getByText('AURORA MEDICAL CENTER KENOSHA',{exact:true}).click()
    await expect(page.locator('details[open] a[href^="tel:"]')).toBeVisible()
    await expect(page.getByRole('link',{name:'Edit hospital'})).toHaveCount(0)
    await page.getByRole('link',{name:'Sign in'}).click()
    await page.getByLabel('Email').fill('admin@example.test')
    await page.getByLabel('Password').fill('CareFinder.Fixture.2026')
    await page.getByRole('button',{name:'Sign in'}).click()
    await expect(page.getByRole('link',{name:'Users',exact:true})).toBeVisible()
    await page.reload()
    await page.getByRole('button',{name:'Sign out'}).click()
    await expect(page.getByRole('link',{name:'Sign in'})).toBeVisible()
    assert.deepEqual(problems,[])
    console.log('Verified Vue, PHP and MariaDB at width',width)
    await context.close()
  }
} finally {
  await browser.close()
}
