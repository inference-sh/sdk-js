import * as main from '../index.js';
import {
  ErrorCodeStaffViewAvailable,
  type CredentialConnectRequest,
  type CredentialHosts,
  type StaffViewAvailableMeta,
} from '../types.js';

/** types regen v0.46.0 (go/models v0.8.218): credential hosts, staff_view_available. */
describe('v0.46.0 credential hosts and staff_view_available (v0.8.218)', () => {
  it('exports ErrorCodeStaffViewAvailable from types and the main barrel', () => {
    expect(ErrorCodeStaffViewAvailable).toBe('staff_view_available');
    expect(main.ErrorCodeStaffViewAvailable).toBe('staff_view_available');
  });

  it('types StaffViewAvailableMeta with team_id for impersonation grant flows', () => {
    const meta: StaffViewAvailableMeta = { team_id: 'team_abc' };
    expect(meta.team_id).toBe('team_abc');
  });

  it('types CredentialHosts with sign and bot host maps for connect/get payloads', () => {
    const hosts: CredentialHosts = {
      hosts: ['api.example.com', '.vendor.io'],
      sign: { default: ['sign-only.example.com'] },
      bot: ['hooks.slack.com'],
    };
    const connect: CredentialConnectRequest = {
      provider: 'custom',
      hosts,
      vault_id: 'vault_join',
    };
    expect(connect.hosts?.sign?.default).toEqual(['sign-only.example.com']);
    expect(connect.vault_id).toBe('vault_join');
  });
});