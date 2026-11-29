import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AuthProvider } from '../context/AuthContext';
import { AuthPage } from '../components/auth/AuthPage';

describe('AuthPage UI Component', () => {
  it('should render the login interface and toggle to registration form', () => {
    render(
      <AuthProvider>
        <AuthPage />
      </AuthProvider>
    );

    // Header Branding
    expect(screen.getByText('CineCraft Studio')).toBeInTheDocument();
    expect(screen.getByText('Enterprise Full-Stack AI Film Production Platform')).toBeInTheDocument();

    // Default tab: Director Sign In
    expect(screen.getByRole('button', { name: /Sign In to Workstation/i })).toBeInTheDocument();

    // Toggle to Create Studio Account
    const registerTab = screen.getByRole('button', { name: /Create Studio Account/i });
    fireEvent.click(registerTab);

    // Full name input should appear
    expect(screen.getByPlaceholderText('Christopher Nolan')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Register Director Account/i })).toBeInTheDocument();
  });

  it('should populate demo director credentials when clicking quick-fill button', () => {
    render(
      <AuthProvider>
        <AuthPage />
      </AuthProvider>
    );

    const quickFillBtn = screen.getByText(/Fill Demo Director Credentials/i);
    fireEvent.click(quickFillBtn);

    const emailInput = screen.getByPlaceholderText('director@cinecraft.studio') as HTMLInputElement;
    expect(emailInput.value).toBe('director@cinecraft.studio');
  });
});
