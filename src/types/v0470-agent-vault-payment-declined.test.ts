import * as main from '../index.js';
import {
  ErrorCodePaymentDeclined,
  ErrorCodePaymentMethodRequired,
  ErrorCodePaymentRequired,
  type AgentConfigInput,
  type AgentVersionDTO,
} from '../types.js';

/** types regen v0.47.0 (go/models v0.8.220): agent vault, payment_declined. */
describe('v0.47.0 agent vault and payment_declined (v0.8.220)', () => {
  it('exports ErrorCodePaymentDeclined from types and the main barrel', () => {
    expect(ErrorCodePaymentDeclined).toBe('payment_declined');
    expect(main.ErrorCodePaymentDeclined).toBe('payment_declined');
  });

  it('keeps payment_declined distinct from payment_required and payment_method_required', () => {
    expect(ErrorCodePaymentDeclined).not.toBe(ErrorCodePaymentRequired);
    expect(ErrorCodePaymentDeclined).not.toBe(ErrorCodePaymentMethodRequired);
    expect(ErrorCodePaymentRequired).toBe('payment_required');
    expect(ErrorCodePaymentMethodRequired).toBe('payment_method_required');
  });

  it('types AgentConfigInput.vault as id or name for version writes and ad-hoc runs', () => {
    const byId: AgentConfigInput = { vault: '0192f3a4-b5c6-7890-abcd-ef1234567890' };
    const byName: AgentConfigInput = { vault: 'team-secrets' };
    expect(byId.vault).toMatch(/^[0-9a-f-]{36}$/);
    expect(byName.vault).toBe('team-secrets');
  });

  it('types AgentVersionDTO.vault as the resolved vault id on published versions', () => {
    const version: Pick<AgentVersionDTO, 'vault' | 'api_scopes'> = {
      vault: '0192f3a4-b5c6-7890-abcd-ef1234567890',
      api_scopes: ['agents'],
    };
    expect(version.vault).toBe('0192f3a4-b5c6-7890-abcd-ef1234567890');
  });
});