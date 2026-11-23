import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from './App';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
describe('workspace access', () => {
  it('shows a sign-in form for an unauthenticated user and reports login failure', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: 'Invalid email or password' }) }));
    render(<App/>);
    await screen.findByRole('button', { name: 'Sign in' });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'user@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Invalid email or password'));
    expect(screen.queryByText('Connected to API')).toBeNull();
  });
  it('shows unavailable status when workspace requests fail', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ email: 'user@example.com' }) }).mockRejectedValue(new Error('Database unavailable')));
    render(<App/>);
    await screen.findByRole('heading', { name: 'API Overview' });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Database unavailable'));
    expect(screen.getByText('API unavailable')).toBeTruthy();
  });
  it('offers self-service sign-up when the API enables it', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ error: 'Sign in required' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ signupEnabled: true }) })
      .mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({ email: 'new@example.com' }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<App/>);
    await screen.findByRole('button', { name: 'Create an account' });
    fireEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'correct horse battery staple' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await screen.findByRole('heading', { name: 'API Overview' });
    expect(fetchMock.mock.calls[2][0]).toContain('/api/auth/signup');
  });
  it('cancels stale workspace reads when navigation changes', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ email: 'user@example.com' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ signupEnabled: false }) })
      .mockImplementation(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    render(<App/>);
    await screen.findByRole('heading', { name: 'API Overview' });
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(2));
    const firstSignal = fetchMock.mock.calls[2][1].signal as AbortSignal;
    expect(firstSignal.aborted).toBe(false);
    fireEvent.click(screen.getAllByRole('button', { name: 'Services' })[0]);
    expect(firstSignal.aborted).toBe(true);
    expect(screen.getByRole('heading', { name: 'Services' })).toBeTruthy();
  });
});
