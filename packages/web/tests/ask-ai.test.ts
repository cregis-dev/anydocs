import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildAskFeedbackRequestBody,
  buildAskRequestBody,
  formatAskResponseMessage,
  groupAskCitationsBySource,
  parseAskResponseText,
  readAskStreamResponse,
  resolveAskEndpoint,
  resolveAskFeedbackEndpoint,
  resolveAskStreamEndpoint,
  shouldUseAskJsonFallback,
} from '../components/ask-ai-api.ts';
import {
  ASK_AI_MARKDOWN_TABLE_CELL_CLASSNAME,
  ASK_AI_MARKDOWN_TABLE_WRAPPER_CLASSNAME,
} from '../components/ask-ai-markdown-styles.ts';

test('resolveAskEndpoint uses an explicit base URL when provided', () => {
  assert.equal(
    resolveAskEndpoint('https://gw.example.com/ask/', {
      protocol: 'https:',
      hostname: 'docs.example.com',
    }),
    'https://gw.example.com/ask/v1/ask',
  );
});

test('resolveAskEndpoint defaults to the same-origin docs proxy', () => {
  assert.equal(
    resolveAskEndpoint('', {
      protocol: 'https:',
      hostname: 'cregis-developer.cregis.dev',
    }),
    '/ask-api/v1/ask',
  );
});

test('resolveAskStreamEndpoint defaults to the same-origin docs proxy stream route', () => {
  assert.equal(
    resolveAskStreamEndpoint('', {
      protocol: 'https:',
      hostname: 'cregis-developer.cregis.dev',
    }),
    '/ask-api/v1/ask/stream',
  );
});

test('resolveAskStreamEndpoint appends the stream route to explicit bases', () => {
  assert.equal(
    resolveAskStreamEndpoint('https://gw.example.com/ask/', {
      protocol: 'https:',
      hostname: 'docs.example.com',
    }),
    'https://gw.example.com/ask/v1/ask/stream',
  );
});

test('resolveAskFeedbackEndpoint defaults to the same-origin docs proxy feedback route', () => {
  assert.equal(
    resolveAskFeedbackEndpoint('', {
      protocol: 'https:',
      hostname: 'cregis-developer.cregis.dev',
    }),
    '/ask-api/v1/ask/feedback',
  );
});

test('resolveAskFeedbackEndpoint derives feedback route from explicit ask URLs', () => {
  assert.equal(
    resolveAskFeedbackEndpoint('https://gw.example.com/ask/', {
      protocol: 'https:',
      hostname: 'docs.example.com',
    }),
    'https://gw.example.com/ask/v1/ask/feedback',
  );
  assert.equal(
    resolveAskFeedbackEndpoint('https://gw.example.com/ask/v1/ask/stream', {
      protocol: 'https:',
      hostname: 'docs.example.com',
    }),
    'https://gw.example.com/ask/v1/ask/feedback',
  );
});

test('buildAskRequestBody includes page context only when known', () => {
  assert.deepEqual(buildAskRequestBody('  How do I sign requests?  ', 'sdk-overview'), {
    question: 'How do I sign requests?',
    context: { current_page_id: 'sdk-overview' },
    options: { max_chunks: 5 },
  });

  assert.deepEqual(buildAskRequestBody('What is Cregis?', null), {
    question: 'What is Cregis?',
    options: { max_chunks: 5 },
  });
});

test('Ask sends the reader language even when translated pages share an id or no page is selected', () => {
  for (const lang of ['en', 'zh', 'zh-Hans', 'zh-Hant']) {
    const body = buildAskRequestBody('wallet', 'wallet', undefined, null, 'session', lang);
    assert.deepEqual(body.context, { current_page_id: 'wallet', lang });
    assert.equal(body.session_id, 'session');
    assert.deepEqual(buildAskRequestBody('wallet', null, undefined, null, null, lang).context, { lang });
    assert.deepEqual(
      buildAskRequestBody('wallet', null, undefined, `nav:${lang}.json:guide`, null, lang).context,
      { scope_id: `nav:${lang}.json:guide`, lang },
    );
  }
});

test('Ask omits unsupported language values while preserving legacy requests', () => {
  for (const lang of [undefined, null, '', 'zh-hans', 'fr']) {
    assert.deepEqual(buildAskRequestBody('wallet', null, undefined, null, null, lang), {
      question: 'wallet',
      options: { max_chunks: 5 },
    });
  }
});

test('buildAskRequestBody includes session_id for multi-turn ask requests', () => {
  assert.deepEqual(
    buildAskRequestBody(
      '用中文回答上面的问题',
      'payment-engine-setup',
      undefined,
      null,
      's_reader_123',
    ),
    {
      question: '用中文回答上面的问题',
      session_id: 's_reader_123',
      context: { current_page_id: 'payment-engine-setup' },
      options: { max_chunks: 5 },
    },
  );
});

test('buildAskFeedbackRequestBody sends thumbs rating, generated answer, and page context', () => {
  assert.deepEqual(
    buildAskFeedbackRequestBody({
      answerId: 'ans_123',
      currentPageId: 'payment-engine-setup',
      generated: 'Use /api/v2/checkout.',
      rating: 1,
      sessionId: 's_reader_123',
    }),
    {
      answer_id: 'ans_123',
      current_page_id: 'payment-engine-setup',
      generated: 'Use /api/v2/checkout.',
      rating: 1,
      session_id: 's_reader_123',
      tags: ['thumbs_up'],
    },
  );

  assert.deepEqual(
    buildAskFeedbackRequestBody({
      answerId: 'ans_123',
      generated: 'Wrong endpoint.',
      rating: -1,
    }),
    {
      answer_id: 'ans_123',
      generated: 'Wrong endpoint.',
      rating: -1,
      tags: ['thumbs_down'],
    },
  );
});

test('Ask AI markdown table styles keep generated tables compact and scrollable', () => {
  assert.match(ASK_AI_MARKDOWN_TABLE_WRAPPER_CLASSNAME, /overflow-x-auto/);
  assert.match(ASK_AI_MARKDOWN_TABLE_WRAPPER_CLASSNAME, /max-w-full/);
  assert.match(ASK_AI_MARKDOWN_TABLE_CELL_CLASSNAME, /align-top/);
  assert.match(ASK_AI_MARKDOWN_TABLE_CELL_CLASSNAME, /break-words/);
  assert.match(ASK_AI_MARKDOWN_TABLE_CELL_CLASSNAME, /text-\[13px\]/);
});

test('formatAskResponseMessage renders answer citations without losing markdown', () => {
  const message = formatAskResponseMessage(
    {
      type: 'answer',
      answer_md: 'Use the official SDK to handle signing.',
      citations: [
        {
          citation_id: 'cit_1',
          title: 'SDKs & Developer Tools',
          url: '/en/sdk-overview#waas-sdk',
        },
      ],
    },
    'en',
  );

  assert.match(message, /Use the official SDK/);
  assert.match(message, /Sources/);
  assert.match(message, /- \[cit_1\] \[SDKs & Developer Tools\]\(\/en\/sdk-overview#waas-sdk\)/);
});

test('groupAskCitationsBySource merges multiple chunk citations from the same page', () => {
  const groups = groupAskCitationsBySource([
    {
      citation_id: 'cit_2',
      title: '支付引擎 30 分钟接入实战',
      page_id: 'payment-engine-quickstart-30min',
      lang: 'zh',
      url: '/zh/payment-engine-quickstart-30min#第-4-步接收订单回调约-7-分钟',
    },
    {
      citation_id: 'cit_4',
      title: '支付引擎 30 分钟接入实战',
      page_id: 'payment-engine-quickstart-30min',
      lang: 'zh',
      url: '/zh/payment-engine-quickstart-30min#第-0-步准备参数约-5-分钟',
    },
    {
      citation_id: 'cit_5',
      title: '支付引擎 30 分钟接入实战',
      page_id: 'payment-engine-quickstart-30min',
      lang: 'zh',
      url: '/zh/payment-engine-quickstart-30min#2-为什么会收到同一订单多次回调',
    },
    {
      citation_id: 'cit_1',
      title: '支付引擎接入准备',
      page_id: 'payment-engine-setup',
      lang: 'zh',
      url: '/zh/payment-engine-setup#步骤五获取-api-key-与项目编号',
    },
  ]);

  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.title, '支付引擎 30 分钟接入实战');
  assert.equal(groups[0]?.url, '/zh/payment-engine-quickstart-30min');
  assert.deepEqual(groups[0]?.citationIds, ['cit_2', 'cit_4', 'cit_5']);
  assert.equal(groups[1]?.title, '支付引擎接入准备');
  assert.deepEqual(groups[1]?.citationIds, ['cit_1']);
});

test('formatAskResponseMessage localizes structured errors for Chinese docs', () => {
  assert.equal(
    formatAskResponseMessage(
      {
        type: 'error',
        code: 'llm_request_failed',
        message: 'upstream failed',
      },
      'zh',
    ),
    '暂时无法回答：upstream failed',
  );
});

test('parseAskResponseText turns gateway HTML into a structured timeout error', () => {
  const response = parseAskResponseText('<!DOCTYPE html><title>504: Gateway time-out</title>', {
    contentType: 'text/html; charset=UTF-8',
    status: 504,
    statusText: 'Gateway Time-out',
  });

  assert.deepEqual(response, {
    type: 'error',
    code: 'gateway_timeout',
    message: 'Gateway Time-out',
  });
});

test('formatAskResponseMessage hides gateway HTML behind a friendly Chinese error', () => {
  assert.equal(
    formatAskResponseMessage(
      {
        type: 'error',
        code: 'gateway_timeout',
        message: 'Gateway Time-out',
      },
      'zh',
    ),
    '暂时无法回答：请求超时，请稍后重试。',
  );
});

test('readAskStreamResponse handles chunked SSE delta, result, and done events', async () => {
  const encoder = new TextEncoder();
  const chunks = [
    'event: status\ndata: {"stage":"received"}\n\n',
    'event: delta\ndata: {"text":"Hello "}\n\n',
    'event: delta\ndata: {"text":"world"}\n\n',
    'event: result\ndata: {"type":"answer","answer_md":"Hello world","citations":[]}\n\n',
    'event: done\ndata: {"ok":true}\n\n',
  ];
  const response = new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );
  const deltas: string[] = [];
  const statuses: string[] = [];

  const result = await readAskStreamResponse(response, {
    onStatus: (stage) => statuses.push(stage),
    onDelta: (text) => deltas.push(text),
  });

  assert.deepEqual(statuses, ['received']);
  assert.deepEqual(deltas, ['Hello ', 'world']);
  assert.deepEqual(result, {
    type: 'answer',
    answer_md: 'Hello world',
    citations: [],
  });
});

test('readAskStreamResponse supports multi-line SSE data fields', async () => {
  const encoder = new TextEncoder();
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            'event: result\n' +
              'data: {"type":"error",\n' +
              'data: "code":"invalid_request",\n' +
              'data: "message":"bad"}\n\n',
          ),
        );
        controller.close();
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );

  assert.deepEqual(await readAskStreamResponse(response), {
    type: 'error',
    code: 'invalid_request',
    message: 'bad',
  });
});

test('readAskStreamResponse turns non-SSE gateway HTML into a structured timeout', async () => {
  const response = new Response('<!DOCTYPE html><title>504: Gateway time-out</title>', {
    status: 504,
    statusText: 'Gateway Time-out',
    headers: { 'Content-Type': 'text/html; charset=UTF-8' },
  });

  assert.deepEqual(await readAskStreamResponse(response), {
    type: 'error',
    code: 'gateway_timeout',
    message: 'Gateway Time-out',
  });
});

test('readAskStreamResponse marks a truncated SSE stream as empty_stream', async () => {
  const encoder = new TextEncoder();
  const response = new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('event: status\ndata: {"stage":"generating"}\n\n'));
        controller.close();
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );

  assert.deepEqual(await readAskStreamResponse(response), {
    type: 'error',
    code: 'empty_stream',
    message: 'empty stream response',
  });
});

test('Ask AI never falls back to the non-stream JSON endpoint', () => {
  assert.equal(
    shouldUseAskJsonFallback({
      streamStarted: false,
      response: { type: 'error', code: 'http_error', message: 'stream endpoint unavailable' },
    }),
    false,
  );
  assert.equal(
    shouldUseAskJsonFallback({
      streamStarted: true,
      response: { type: 'error', code: 'empty_stream', message: 'empty stream response' },
    }),
    false,
  );
  assert.equal(
    shouldUseAskJsonFallback({
      streamStarted: false,
      error: new Error('Failed to fetch'),
    }),
    false,
  );
});

test('Ask sources preserve ordinary links and keep unsupported destinations as plain labels', async () => {
  const urls = ['/en/guide#one', '../page', '#section', 'https://example.org/help', 'mailto:help@example.org'];
  const citations = [...urls, 'javascript:void(0)', '//example.org', 'data:text/plain,test', 'java\tscript:noop'].map((url, i) => ({
    citation_id: 'cit_' + i, title: 'Source ' + i, url,
  }));
  const answer = { type: 'answer' as const, answer_md: 'Result', citations };
  const json = JSON.stringify(answer);
  const stream = new Response('event: result\ndata: ' + json + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
  for (const result of [parseAskResponseText(json), await readAskStreamResponse(stream)]) {
    assert.equal(result.type, 'answer');
    assert.deepEqual(result.citations?.map(entry => entry.url), [...urls, null, null, null, null]);
    assert.equal(result.citations?.[5].title, 'Source 5');
  }
  const formatted = formatAskResponseMessage(answer, 'en');
  assert.match(formatted, /\[Source 0\]\(\/en\/guide#one\)/);
  assert.match(formatted, /\[cit_5\] Source 5/);
  assert.doesNotMatch(formatted, /javascript:|data:text|\(\/\/example|script:noop/);
  assert.equal(groupAskCitationsBySource(citations)[5].url, null);
});
