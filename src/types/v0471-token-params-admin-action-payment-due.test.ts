import * as main from '../index.js';
import {
  AuthMethodFlowAuthorizationCode,
  AuthMethodOAuth2,
  NotificationTypePaymentDue,
  NotificationTypeSubscriptionPaymentFailed,
  type AdminElevationStatus,
  type AuthMethod,
} from '../types.js';

/** types regen v0.47.1 (go/models v0.8.221): token_params, admin_action_until, payment_due. */
describe('v0.47.1 AuthMethod.token_params (v0.8.221)', () => {
  it('types grant-specific token request fields for non-RFC-6749 exchanges', () => {
    const auth: Pick<AuthMethod, 'kind' | 'flow' | 'token_params'> = {
      kind: AuthMethodOAuth2,
      flow: AuthMethodFlowAuthorizationCode,
      token_params: {
        authorization_code: { type: 'web_server' },
        refresh_token: { type: 'refresh' },
      },
    };
    expect(auth.token_params?.authorization_code).toEqual({ type: 'web_server' });
    expect(auth.token_params?.refresh_token).toEqual({ type: 'refresh' });
  });
});

describe('v0.47.1 AdminElevationStatus.admin_action_until (v0.8.221)', () => {
  it('types the staff admin action window end separately from admin_power_until', () => {
    const status: AdminElevationStatus = {
      elevated: true,
      admin_power: true,
      admin_power_until: '2026-12-04T13:00:00Z',
      admin_action_until: '2026-12-04T13:15:00Z',
    };
    expect(status.admin_action_until).toBe('2026-12-04T13:15:00Z');
    expect(status.admin_power_until).not.toBe(status.admin_action_until);
  });
});

describe('v0.47.1 NotificationType payment_due (v0.8.221)', () => {
  it('exports NotificationTypePaymentDue from types and the main barrel', () => {
    expect(NotificationTypePaymentDue).toBe('payment_due');
    expect(main.NotificationTypePaymentDue).toBe('payment_due');
  });

  it('keeps payment_due distinct from subscription_payment_failed alerts', () => {
    expect(NotificationTypePaymentDue).not.toBe(NotificationTypeSubscriptionPaymentFailed);
    expect(NotificationTypeSubscriptionPaymentFailed).toBe('subscription_payment_failed');
  });
});