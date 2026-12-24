import {
  tool,
  appTool,
  agentTool,
  webhookTool,
  httpTool,
  callTool,
  mcpTool,
  internalTools,
  string,
  number,
  integer,
  boolean,
  enumOf,
  object,
  array,
  optional,
} from './tool-builder.js';
import {
  ToolTypeClient,
  ToolTypeApp,
  ToolTypeAgent,
  ToolTypeHook,
  ToolTypeHTTP,
  ToolTypeMCP,
  CredentialProviderGoogle,
  CredentialProviderGCP,
} from './types.js';

describe('Schema Helpers', () => {
  describe('string', () => {
    it('creates string schema without description', () => {
      const schema = string();
      expect(schema).toEqual({ type: 'string' });
    });

    it('creates string schema with description', () => {
      const schema = string('User name');
      expect(schema).toEqual({ type: 'string', description: 'User name' });
    });
  });

  describe('number', () => {
    it('creates number schema', () => {
      expect(number()).toEqual({ type: 'number' });
      expect(number('Temperature')).toEqual({ type: 'number', description: 'Temperature' });
    });
  });

  describe('integer', () => {
    it('creates integer schema', () => {
      expect(integer()).toEqual({ type: 'integer' });
      expect(integer('Age')).toEqual({ type: 'integer', description: 'Age' });
    });
  });

  describe('boolean', () => {
    it('creates boolean schema', () => {
      expect(boolean()).toEqual({ type: 'boolean' });
      expect(boolean('Is active')).toEqual({ type: 'boolean', description: 'Is active' });
    });
  });

  describe('enumOf', () => {
    it('creates enum schema', () => {
      const schema = enumOf(['low', 'medium', 'high']);
      expect(schema).toEqual({ type: 'string', enum: ['low', 'medium', 'high'] });
    });

    it('creates enum schema with description', () => {
      const schema = enumOf(['a', 'b'], 'Priority level');
      expect(schema).toEqual({ type: 'string', enum: ['a', 'b'], description: 'Priority level' });
    });
  });

  describe('object', () => {
    it('creates object schema with nested properties', () => {
      const schema = object({
        name: string('Name'),
        age: integer('Age'),
      });
      expect(schema).toEqual({
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Name' },
          age: { type: 'integer', description: 'Age' },
        },
      });
    });

    it('creates object schema with description', () => {
      const schema = object({ x: number() }, 'Coordinates');
      expect(schema.description).toBe('Coordinates');
    });
  });

  describe('array', () => {
    it('creates array schema', () => {
      const schema = array(string('Tag'));
      expect(schema).toEqual({
        type: 'array',
        items: { type: 'string', description: 'Tag' },
      });
    });

    it('creates array schema with description', () => {
      const schema = array(integer(), 'List of IDs');
      expect(schema).toEqual({
        type: 'array',
        items: { type: 'integer' },
        description: 'List of IDs',
      });
    });
  });

  describe('optional', () => {
    it('marks schema as optional', () => {
      const schema = optional(string('Optional field'));
      expect(schema).toEqual({ type: 'string', description: 'Optional field', optional: true });
    });

    it('preserves original schema properties', () => {
      const schema = optional(enumOf(['a', 'b'], 'Choice'));
      expect(schema.enum).toEqual(['a', 'b']);
      expect(schema.optional).toBe(true);
    });
  });
});

describe('ClientToolBuilder (tool)', () => {
  it('creates minimal tool', () => {
    const t = tool('my_tool').build();
    expect(t).toEqual({
      name: 'my_tool',
      display_name: 'my_tool',
      description: '',
      type: ToolTypeClient,
      require_approval: undefined,
      client: {
        input_schema: { type: 'object', properties: {}, required: [] },
      },
    });
  });

  it('creates tool with description', () => {
    const t = tool('greet').describe('Says hello').build();
    expect(t.description).toBe('Says hello');
  });

  it('creates tool with display name', () => {
    const t = tool('get_data').display('Get Data').build();
    expect(t.display_name).toBe('Get Data');
  });

  it('creates tool with displayName alias', () => {
    const t = tool('get_data').displayName('Get Data').build();
    expect(t.display_name).toBe('Get Data');
  });

  it('returns schema and handler from handler()', async () => {
    const clientTool = tool('greet')
      .describe('Say hi')
      .param('name', string('Name'))
      .handler(async (args) => `Hello, ${args.name}`);

    expect(clientTool.schema.name).toBe('greet');
    expect(await clientTool.handler({ name: 'Ada' })).toBe('Hello, Ada');
  });

  it('creates tool with parameters', () => {
    const t = tool('add')
      .param('a', number('First number'))
      .param('b', number('Second number'))
      .build();

    expect(t.client?.input_schema).toEqual({
      type: 'object',
      properties: {
        a: { type: 'number', description: 'First number' },
        b: { type: 'number', description: 'Second number' },
      },
      required: ['a', 'b'],
    });
  });

  it('handles optional parameters correctly', () => {
    const t = tool('search')
      .param('query', string('Search query'))
      .param('limit', optional(integer('Max results')))
      .build();

    expect(t.client?.input_schema.required).toEqual(['query']);
    expect(t.client?.input_schema.properties).toHaveProperty('limit');
  });

  it('creates tool with require approval', () => {
    const t = tool('dangerous').requireApproval().build();
    expect(t.require_approval).toBe(true);
  });

  it('creates tool with nested object parameters', () => {
    const t = tool('create_user')
      .param('user', object({
        name: string('Name'),
        email: string('Email'),
      }, 'User data'))
      .build();

    const schema = t.client?.input_schema;
    expect(schema?.properties?.user).toMatchObject({
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Name' },
        email: { type: 'string', description: 'Email' },
      },
      required: ['name', 'email'],
    });
  });

  it('propagates required into nested objects with optional fields', () => {
    const t = tool('update_user')
      .param('user', object({
        name: string('Name'),
        bio: optional(string('Bio')),
      }))
      .build();

    const userProp = t.client?.input_schema.properties?.user as Record<string, unknown>;
    expect(userProp.required).toEqual(['name']);
  });

  it('creates tool with array parameters', () => {
    const t = tool('process_items')
      .param('items', array(string('Item'), 'List of items'))
      .build();

    expect(t.client?.input_schema.properties?.items).toMatchObject({
      type: 'array',
      items: { type: 'string', description: 'Item' },
    });
  });
});

describe('AppToolBuilder (appTool)', () => {
  it('creates app tool with reference', () => {
    const t = appTool('generate', 'infsh/flux@v1.0')
      .describe('Generate image')
      .build();

    expect(t.type).toBe(ToolTypeApp);
    expect(t.app).toEqual({ ref: 'infsh/flux@v1.0' });
    expect(t.description).toBe('Generate image');
  });

  it('handles app reference with latest version', () => {
    const t = appTool('browse', 'my-org/browser@latest').build();
    expect(t.app).toEqual({ ref: 'my-org/browser@latest' });
  });

  it('includes parameters', () => {
    const t = appTool('fetch', 'infsh/fetch@v1')
      .param('url', string('URL to fetch'))
      .build();

    expect(t.name).toBe('fetch');
    // Note: App tools don't use client input_schema, params are for documentation
  });

  it('supports function selection for multi-function apps', () => {
    const t = appTool('upscale', 'infsh/sdxl@v1')
      .function('upscale')
      .describe('Upscale an image')
      .build();

    expect(t.app?.function).toBe('upscale');
  });

  it('supports session enabled for stateful apps', () => {
    const t = appTool('browser', 'infsh/browser-use@v1')
      .sessionEnabled()
      .describe('Control a browser')
      .build();

    expect(t.app?.session_enabled).toBe(true);
  });

  it('supports full configuration with function and session', () => {
    const t = appTool('chat', 'infsh/chatbot@v1')
      .describe('Chat with context')
      .function('stream')
      .sessionEnabled()
      .setup({ api_key: 'secret' })
      .input({ temperature: 0.7 })
      .build();

    expect(t.app).toEqual({
      ref: 'infsh/chatbot@v1',
      function: 'stream',
      session_enabled: true,
      setup: { api_key: 'secret' },
      input: { temperature: 0.7 },
    });
  });
});

describe('AgentToolBuilder (agentTool)', () => {
  it('creates agent tool with reference', () => {
    const t = agentTool('research', 'acme/researcher@v2')
      .describe('Research a topic')
      .build();

    expect(t.type).toBe(ToolTypeAgent);
    expect(t.agent).toEqual({ ref: 'acme/researcher@v2' });
  });

  it('supports display name and approval', () => {
    const t = agentTool('coder', 'infsh/code-agent@latest')
      .display('Code Assistant')
      .requireApproval()
      .build();

    expect(t.display_name).toBe('Code Assistant');
    expect(t.require_approval).toBe(true);
  });
});

describe('HTTPToolBuilder (httpTool)', () => {
  it('includes custom method and headers in the built tool', () => {
    const t = httpTool('fetch', 'https://api.example.com/data')
      .method('GET')
      .header('X-Custom', '1')
      .build();

    expect(t.http?.method).toBe('GET');
    expect(t.http?.headers).toEqual({ 'X-Custom': '1' });
  });

  it('omits method when POST is the default', () => {
    const t = httpTool('post', 'https://api.example.com').build();
    expect(t.http?.method).toBeUndefined();
  });

  it('omits http.auth when no auth() is configured (same as type none)', () => {
    const t = httpTool('public_fetch', 'https://api.example.com/open').build();

    expect(t.http?.auth).toBeUndefined();
  });

  it('should attach credential auth with provider only (INF-1012)', () => {
    const t = httpTool('gmail_send', 'https://api.example.com/send')
      .auth({ credential: CredentialProviderGoogle })
      .build();

    expect(t.type).toBe(ToolTypeHTTP);
    expect(t.http?.auth).toEqual({
      type: 'credential',
      provider: CredentialProviderGoogle,
    });
    expect(t.http?.auth).not.toHaveProperty('credential_id');
  });

  it('rejects credentialId at compile time and drops it at runtime (INF-1012)', () => {
    const t = httpTool('gmail_send', 'https://api.example.com/send')
      // @ts-expect-error credentialId was removed from auth()
      .auth({ credential: CredentialProviderGoogle, credentialId: 'int-123' })
      .build();

    expect(t.http?.auth).toEqual({ type: 'credential', provider: CredentialProviderGoogle });
  });

  it('ignores removed integration / integrationId auth options (v0.8.0)', () => {
    const t = httpTool('calendar_read', 'https://api.example.com/calendar')
      // Legacy callers may still pass old keys at runtime after upgrading.
      .auth({
        integration: CredentialProviderGCP,
        integrationId: 'sa-int-1',
      } as never)
      .build();

    expect(t.http?.auth).toBeUndefined();
  });

  it('should attach api key auth with default header', () => {
    const t = httpTool('fetch', 'https://api.example.com').auth({ apiKey: 'KEY' }).build();

    expect(t.http?.auth).toEqual({
      type: 'api_key',
      secret: 'KEY',
      header: 'X-API-Key',
    });
  });

  it('should attach bearer auth', () => {
    const t = httpTool('fetch', 'https://api.example.com')
      .auth({ bearer: 'token-abc' })
      .build();

    expect(t.http?.auth).toEqual({
      type: 'bearer',
      secret: 'token-abc',
    });
  });

  it('callTool should be an alias for httpTool', () => {
    const t = callTool('ping', 'https://api.example.com/ping').method('GET').build();
    expect(t.type).toBe(ToolTypeHTTP);
    expect(t.http?.method).toBe('GET');
  });

  it('should generate input_schema from parameters', () => {
    const t = httpTool('create_item', 'https://api.example.com/items')
      .param('title', string('Item title'))
      .param('quantity', optional(integer('Stock count')))
      .build();

    expect(t.http?.input_schema).toEqual({
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Item title' },
        quantity: { type: 'integer', description: 'Stock count' },
      },
      required: ['title'],
    });
  });

  it('should generate input_schema for callTool parameters', () => {
    const t = callTool('lookup', 'https://api.example.com/lookup')
      .param('query', string('Search query'))
      .param('limit', optional(integer('Max results')))
      .build();

    expect(t.http?.input_schema).toEqual({
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query' },
        limit: { type: 'integer', description: 'Max results' },
      },
      required: ['query'],
    });
  });

  it('should attach api key auth with custom header name', () => {
    const t = httpTool('fetch', 'https://api.example.com')
      .auth({ apiKey: 'KEY', header: 'Authorization' })
      .build();

    expect(t.http?.auth).toEqual({
      type: 'api_key',
      secret: 'KEY',
      header: 'Authorization',
    });
  });
});

describe('MCPToolBuilder (mcpTool)', () => {
  it('creates MCP tool with server slug and tool name', () => {
    const t = mcpTool('search_docs', { server: 'notion', toolName: 'search' }).describe('Search docs').build();

    expect(t.type).toBe(ToolTypeMCP);
    expect(t.mcp).toEqual({ server: 'notion', tool_name: 'search' });
    expect(t.description).toBe('Search docs');
  });

  it('emits only server and tool_name (INF-1012)', () => {
    const t = mcpTool('x', { server: 'notion', toolName: 'search' }).build();

    expect(t.mcp).toEqual({ server: 'notion', tool_name: 'search' });
  });

  it('rejects credentialId at compile time and drops it at runtime (INF-1012)', () => {
    // @ts-expect-error credentialId was removed from MCPToolTarget
    const t = mcpTool('x', { server: 'notion', toolName: 'search', credentialId: 'cred-1' }).build();

    expect(t.mcp).toEqual({ server: 'notion', tool_name: 'search' });
  });

  it('rejects the removed positional form and a missing server at compile time (INF-1012)', () => {
    // @ts-expect-error mcpTool(name, credentialId, toolName) was removed
    expect(() => mcpTool('x', 'cred-1', 'search')).toBeDefined();
    // @ts-expect-error server is required
    expect(() => mcpTool('x', { toolName: 'search' })).toBeDefined();
  });

  it('omits credential_id when only server slug and tool are set', () => {
    const t = mcpTool('list_files', { server: 'filesystem', toolName: 'list' }).build();

    expect(t.mcp).toEqual({ server: 'filesystem', tool_name: 'list' });
    expect(t.mcp).not.toHaveProperty('credential_id');
  });
});

describe('WebhookToolBuilder (webhookTool)', () => {
  it('creates webhook tool with URL', () => {
    const t = webhookTool('notify', 'https://api.example.com/webhook')
      .describe('Send notification')
      .build();

    expect(t.type).toBe(ToolTypeHook);
    expect(t.hook?.url).toBe('https://api.example.com/webhook');
    expect(t.description).toBe('Send notification');
  });

  it('includes secret key', () => {
    const t = webhookTool('slack', 'https://hooks.slack.com/services/xxx')
      .secret('SLACK_SECRET')
      .build();

    expect(t.hook?.secret).toBe('SLACK_SECRET');
  });

  it('generates input schema for parameters', () => {
    const t = webhookTool('send', 'https://api.example.com')
      .param('message', string('Message'))
      .param('priority', optional(enumOf(['low', 'high'])))
      .build();

    expect(t.hook?.input_schema).toEqual({
      type: 'object',
      properties: {
        message: { type: 'string', description: 'Message' },
        priority: { type: 'string', enum: ['low', 'high'] },
      },
      required: ['message'],
    });
  });
});

describe('InternalToolsBuilder (internalTools)', () => {
  it('creates empty config by default', () => {
    const config = internalTools().build();
    expect(config).toEqual({});
  });

  it('enables plan tools', () => {
    const config = internalTools().plan().build();
    expect(config).toEqual({ plan: true });
  });

  it('enables memory tools', () => {
    const config = internalTools().memory().build();
    expect(config).toEqual({ memory: true });
  });

  it('enables widget tools', () => {
    const config = internalTools().widget().build();
    expect(config).toEqual({ widget: true });
  });

  it('enables finish tool', () => {
    const config = internalTools().finish().build();
    expect(config).toEqual({ finish: true });
  });

  it('enables meta tools', () => {
    const config = internalTools().meta().build();
    expect(config).toEqual({ meta: true });
  });

  it('enables remote tools', () => {
    const config = internalTools().remote().build();
    expect(config).toEqual({ remote: true });
  });

  it('allows explicit disable of remote tools', () => {
    const config = internalTools().remote(false).build();
    expect(config).toEqual({ remote: false });
  });

  it('does not enable remote tools when using all()', () => {
    const config = internalTools().all().build();
    expect(config.remote).toBeUndefined();
  });

  it('enables knowledge tools', () => {
    const config = internalTools().knowledge().build();
    expect(config).toEqual({ knowledge: true });
  });

  it('does not enable knowledge tools when using all()', () => {
    const config = internalTools().all().build();
    expect(config.knowledge).toBeUndefined();
  });

  it('does not enable other opt-in categories when using all()', () => {
    const config = internalTools().all().build();
    expect(config.agent).toBeUndefined();
    expect(config.artifact).toBeUndefined();
    expect(config.skills).toBeUndefined();
    expect(config.meta).toBeUndefined();
    expect(config.remote).toBeUndefined();
    expect(config.wait).toBeUndefined();
    expect(config.credentials).toBeUndefined();
  });

  it('enables wait tool (opt-in)', () => {
    const config = internalTools().wait().build();
    expect(config).toEqual({ wait: true });
  });

  it('allows explicit disable of wait tool', () => {
    const config = internalTools().wait(false).build();
    expect(config).toEqual({ wait: false });
  });

  it('enables credentials tools (opt-in)', () => {
    const config = internalTools().credentials().build();
    expect(config).toEqual({ credentials: true });
  });

  it('allows explicit disable of credentials tools', () => {
    const config = internalTools().credentials(false).build();
    expect(config).toEqual({ credentials: false });
  });

  it('sets background jobs', () => {
    const config = internalTools().jobs().build();
    expect(config).toEqual({ jobs: true });
  });

  it('allows explicit disable of background jobs', () => {
    const config = internalTools().jobs(false).build();
    expect(config).toEqual({ jobs: false });
  });

  it('sets view_files on and off, and leaves it out of all() and none()', () => {
    expect(internalTools().view().build()).toEqual({ view: true });
    expect(internalTools().view(false).build()).toEqual({ view: false });
    expect(internalTools().all().build().view).toBeUndefined();
    expect(internalTools().view().none().build().view).toBe(true);
  });

  it('leaves jobs unset in all() and untouched by none()', () => {
    expect(internalTools().all().build().jobs).toBeUndefined();
    expect(internalTools().jobs().none().build().jobs).toBe(true);
  });

  it('does not clear opt-in categories when using none()', () => {
    const config = internalTools().knowledge().agent().none().build();
    expect(config).toEqual({
      plan: false,
      memory: false,
      widget: false,
      finish: false,
      knowledge: true,
      agent: true,
    });
  });

  it('maps agent() to the agent config key (not spawn)', () => {
    const config = internalTools().agent(false).build();
    expect(config).toEqual({ agent: false });
    expect(config).not.toHaveProperty('spawn');
  });

  it('does not expose hostContext() on the builder (removed in v0.14.1)', () => {
    expect((internalTools() as unknown as Record<string, unknown>).hostContext).toBeUndefined();
  });

  it('sets the remaining opt-in categories', () => {
    const config = internalTools().skills(false).artifact().agent().build();
    expect(config).toEqual({ skills: false, artifact: true, agent: true });
  });

  it('chains multiple tool enables', () => {
    const config = internalTools().plan().memory().widget().build();
    expect(config).toEqual({ plan: true, memory: true, widget: true });
  });

  it('enables all tools with all()', () => {
    const config = internalTools().all().build();
    expect(config).toEqual({ plan: true, memory: true, widget: true, finish: true });
  });

  it('disables all tools with none()', () => {
    const config = internalTools().none().build();
    expect(config).toEqual({ plan: false, memory: false, widget: false, finish: false });
  });

  it('allows explicit disable', () => {
    const config = internalTools().plan(false).memory(true).build();
    expect(config).toEqual({ plan: false, memory: true });
  });
});

describe('Fluent API chaining', () => {
  it('supports full fluent chain', () => {
    const t = tool('complex')
      .display('Complex Tool')
      .describe('A complex tool with many params')
      .param('name', string('Name'))
      .param('count', integer('Count'))
      .param('options', optional(object({
        verbose: boolean('Verbose mode'),
        tags: array(string('Tag')),
      })))
      .requireApproval()
      .build();

    expect(t.name).toBe('complex');
    expect(t.display_name).toBe('Complex Tool');
    expect(t.description).toBe('A complex tool with many params');
    expect(t.require_approval).toBe(true);
    expect(t.client?.input_schema.required).toEqual(['name', 'count']);
  });
});


describe('client tool handlers returning files', () => {
  it('a builder handler may return text with attachments', async () => {
    const shot = tool('screenshot')
      .describe('Screenshot of the page')
      .handler(async () => ({
        result: 'captured',
        attachments: [{ uri: 'https://cloud.inference.sh/f/shot.png', filename: 'shot.png', content_type: 'image/png' }],
      }));
    await expect(Promise.resolve(shot.handler({}))).resolves.toEqual({
      result: 'captured',
      attachments: [{ uri: 'https://cloud.inference.sh/f/shot.png', filename: 'shot.png', content_type: 'image/png' }],
    });
  });
});
