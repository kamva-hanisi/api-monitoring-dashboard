import { expect, test } from '@playwright/test';

const api = 'http://localhost:4400/api';
const owner = { email: process.env.E2E_EMAIL!, password: process.env.E2E_PASSWORD! };
const member = { email: process.env.E2E_SECOND_EMAIL!, password: process.env.E2E_SECOND_PASSWORD! };

test('configure monitoring and publishing, then invite a read-only workspace member', async ({ page, browser, request }) => {
  test.setTimeout(150000);
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.goto('/sign-in', { waitUntil: 'domcontentloaded' });
  await page.getByLabel('Email', { exact: true }).fill(owner.email);
  await page.getByLabel('Password', { exact: true }).fill(owner.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('button', { name: 'Add service', exact: true }).click();
  await page.getByLabel('Service name').fill('Checkout health');
  await page.getByLabel('Endpoint URL').fill('https://checkout.example.test/health?secret=private');
  await page.getByLabel('Enable endpoint checks').check();
  await page.getByLabel('Expected HTTP status').fill('204');
  await page.getByLabel('Failures before alert').fill('3');
  await page.getByRole('button', { name: 'Save service' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Service created' })).toBeVisible();
  expect((await request.post(api + '/auth/login', { data: owner })).ok()).toBeTruthy();
  const list = await (await request.get(api + '/services')).json();
  const service = list.items.find((item: { name: string }) => item.name === 'Checkout health');
  expect(service).toMatchObject({ expectedStatusCode: 204, failureThreshold: 3 });

  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await nav.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Alerts', exact: true }).click();
  await page.getByLabel('Destination name').fill('On-call inbox');
  await page.getByLabel('Webhook URL').fill('https://alerts.example.test/hooks/secret');
  await page.getByRole('button', { name: 'Add destination' }).click();
  await expect(page.getByText('On-call inbox', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Send test alert' }).click();
  await expect(page.getByText('Test alert', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Maintenance', exact: true }).click();
  const localTime = (time: number) => new Date(time - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  await page.getByLabel('Maintenance name').fill('Datastore upgrade');
  await page.getByRole('combobox', { name: 'Service', exact: true }).selectOption(service.id);
  await page.getByLabel('Starts at').fill(localTime(Date.now() - 60_000));
  await page.getByLabel('Ends at').fill(localTime(Date.now() + 3_600_000));
  await page.getByRole('button', { name: 'Schedule maintenance' }).click();
  await expect(page.getByText('Datastore upgrade', { exact: true })).toBeVisible();
  const check = await request.post(api + '/services/' + service.id + '/check', { data: {} });
  expect(check.status()).toBe(202);
  expect(await check.json()).toMatchObject({ checked: false });

  await page.getByRole('button', { name: 'Publishing', exact: true }).click();
  await page.getByLabel('Page title').fill('Checkout availability');
  await page.getByLabel('URL slug').fill('checkout-availability');
  await page.getByRole('checkbox', { name: 'Checkout health' }).check();
  await page.getByRole('checkbox', { name: 'Publish this page' }).check();
  await page.getByRole('button', { name: 'Save status page' }).click();
  await expect(page.getByRole('link', { name: 'Open public status page' })).toBeVisible();
  await page.getByRole('combobox', { name: 'Report destination' }).selectOption({ label: 'On-call inbox' });
  await page.getByRole('combobox', { name: 'Frequency' }).selectOption('daily');
  await page.getByRole('button', { name: 'Save schedule' }).click();
  await expect(page.getByText(/Next delivery/)).toBeVisible();

  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await page.getByLabel('Invite email').fill(member.email);
  await page.getByRole('button', { name: 'Create invitation' }).click();
  const invitation = await page.getByLabel('Invitation link').inputValue();
  expect(invitation).toContain('#invite=');

  const memberContext = await browser.newContext();
  try {
    await memberContext.route('https://fonts.googleapis.com/**', route => route.abort());
    const guest = await memberContext.newPage();
    await guest.goto(new URL('/status/checkout-availability', page.url()).href, { waitUntil: 'domcontentloaded' });
    await expect(guest.getByRole('heading', { name: 'Checkout availability' })).toBeVisible();
    await expect(guest.getByText('Checkout health', { exact: true })).toBeVisible();
    await expect(guest.getByText('Maintenance', { exact: true })).toBeVisible();
    const publicResponse = await memberContext.request.get(api + '/public/status/checkout-availability');
    const status = await publicResponse.json();
    expect(status.services).toHaveLength(1);
    expect(status.services[0]).not.toHaveProperty('endpoint');
    await guest.goto(invitation, { waitUntil: 'domcontentloaded' });
    await guest.getByLabel('Email', { exact: true }).fill(member.email);
    await guest.getByLabel('Password', { exact: true }).fill(member.password);
    await guest.getByRole('button', { name: 'Sign in', exact: true }).click();
    await guest.getByRole('button', { name: 'Accept invitation' }).click();
    await expect(guest.getByText('Invitation accepted.', { exact: true })).toBeVisible();
    const workspaces = await (await memberContext.request.get(api + '/workspaces')).json();
    const shared = workspaces.find((item: { role: string }) => item.role === 'viewer');
    expect(shared.name).toBe(owner.email);
    await expect(guest.getByRole('combobox', { name: 'Workspace', exact: true })).toHaveValue(shared.id);
    await expect(guest.getByRole('button', { name: 'Add service', exact: true })).toHaveCount(0);
    const headers = { 'X-Pulseboard-Workspace': shared.id };
    const denied = await memberContext.request.patch(api + '/services/' + service.id, { headers, data: { failureThreshold: 2 } });
    expect(denied.status()).toBe(403);
    await page.getByRole('button', { name: 'Refresh members' }).click();
    await page.getByLabel('Role for ' + member.email).selectOption('editor');
    await expect(page.getByText('Role updated.', { exact: true })).toBeVisible();
    const changed = await memberContext.request.patch(api + '/services/' + service.id, { headers, data: { failureThreshold: 2 } });
    expect(changed.ok()).toBeTruthy();
  } finally {
    await memberContext.close();
  }
});
