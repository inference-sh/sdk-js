import * as main from '../index.js';
import * as types from '../types.js';
import {
  AuthMethodAPIKey,
  AuthMethodAPIKeyInHeader,
  AuthMethodClientAuthBody,
  AuthMethodFlowAuthorizationCode,
  AuthMethodHTTP,
  AuthMethodHTTPBearer,
  AuthMethodJWTHS256,
  AuthMethodOAuth2,
  AuthMethodRefreshAlways,
  AuthMethodTokenRequestForm,
  AuthMethodTransportH2,
  type AuthMethod,
  type AuthMethodSign,
  type CompanySeed,
  type CompanySummary,
  type CredentialConfigDTO,
  type CredentialRequirement,
} from '../types.js';

/**
 * INF-1079 (v0.28–v0.29): credentials vocabulary renamed AuthScheme* →
 * AuthMethod*, Provider* catalog → Company*, auth_scheme_id → auth_provider_id.
 * Wire JSON is unchanged; integrators depend on the new exported names.
 */
describe('INF-1079 AuthMethod constants', () => {
  it('exports AuthMethod kind and wire literals from types and the main barrel', () => {
    expect(AuthMethodOAuth2).toBe('oauth2');
    expect(AuthMethodAPIKey).toBe('api_key');
    expect(AuthMethodHTTP).toBe('http');
    expect(main.AuthMethodOAuth2).toBe('oauth2');
    expect(main.AuthMethodAPIKey).toBe('api_key');
    expect(main.AuthMethodHTTP).toBe('http');
  });

  it('exports oauth2, api_key, and http helper constants used in manifests', () => {
    expect(AuthMethodFlowAuthorizationCode).toBe('authorization_code');
    expect(AuthMethodAPIKeyInHeader).toBe('header');
    expect(AuthMethodHTTPBearer).toBe('bearer');
    expect(AuthMethodClientAuthBody).toBe('body');
    expect(AuthMethodTokenRequestForm).toBe('form');
    expect(AuthMethodRefreshAlways).toBe('always');
    expect(AuthMethodTransportH2).toBe('h2');
    expect(AuthMethodJWTHS256).toBe('HS256');
    expect(main.AuthMethodFlowAuthorizationCode).toBe('authorization_code');
    expect(main.AuthMethodHTTPBearer).toBe('bearer');
  });

  it('types CredentialRequirement auth seeds with AuthMethod', () => {
    const auth: AuthMethod = {
      kind: AuthMethodAPIKey,
      in: AuthMethodAPIKeyInHeader,
      param_name: 'X-API-Key',
    };
    const entry: CredentialRequirement = {
      slug: 'acme',
      provider: { name: 'Acme', website: 'acme.com' },
      auth,
      secrets: ['ACME_API_KEY'],
    };
    expect(entry.auth?.kind).toBe('api_key');
    expect(entry.provider?.name).toBe('Acme');
  });

  it('keeps AuthMethodSign egress signing parameters assignable', () => {
    const sign: AuthMethodSign = {
      preset: 'tc3',
      key_id: 'SECRET_ID',
      secret: 'SECRET_KEY',
      region: 'ap-southeast-1',
      service: 'ark',
      hosts: ['open.example.com'],
    };
    expect(sign.preset).toBe('tc3');
    expect(sign.hosts).toEqual(['open.example.com']);
  });
});

describe('INF-1079 Company grouping on credential catalogs', () => {
  it('types CompanySummary on CredentialConfigDTO.company', () => {
    const company: CompanySummary = {
      name: 'Slack',
      website: 'https://slack.com',
      icon_url: 'https://slack.com/icon.png',
    };
    const config: CredentialConfigDTO = {
      slug: 'slack',
      provider: 'slack',
      company,
      type: 'oauth',
      name: 'Slack',
      short_name: 'Slack',
      description: 'Workspace messaging',
      allows_byok: false,
      available: true,
      has_managed: true,
      connection_scope: 'team',
    };
    expect(config.company?.name).toBe('Slack');
  });

  it('types CompanySeed on CredentialRequirement.provider (wire key unchanged)', () => {
    const seed: CompanySeed = {
      slug: 'acme',
      name: 'Acme CRM',
      website: 'https://acme.example',
      docs_uri: 'https://acme.example/docs',
    };
    expect(seed.name).toBe('Acme CRM');
  });
});

describe('INF-1079 removed AuthScheme and Provider export names', () => {
  const removed = [
    'AuthSchemeDTO',
    'AuthSchemeCreateRequest',
    'AuthSchemeUpdateRequest',
    'AuthSchemeKind',
    'AuthSchemeFlow',
    'AuthSchemeAPIKeyIn',
    'AuthSchemeHTTPScheme',
    'AuthSchemeClientAuth',
    'AuthSchemeSpec',
    'ProviderDTO',
    'ProviderSeed',
    'ProviderSummary',
    'ProviderTreeDTO',
    'ProviderUpsertRequest',
    'ProviderCategory',
    'ProviderStatus',
  ] as const;

  it.each(removed)('does not export legacy %s after vocabulary rename', (name) => {
    expect(name in types).toBe(false);
    expect(name in main).toBe(false);
  });
});