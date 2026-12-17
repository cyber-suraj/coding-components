import { TestBed } from '@angular/core/testing';
import { DOCUMENT } from '@angular/common';
import { CodingScheme } from '@iqbspecs/coding-scheme';
import { take } from 'rxjs';

import { VeronaAPIService } from './verona-api.service';

describe('VeronaAPIService', () => {
  const createDocumentWithMetadata = (metadata: unknown): Document => {
    const doc = document.implementation.createHTMLDocument('test');
    const metaEl = doc.createElement('div');
    metaEl.id = 'meta_data';
    metaEl.textContent = JSON.stringify(metadata);
    doc.body.appendChild(metaEl);
    return doc;
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DOCUMENT,
          useValue: createDocumentWithMetadata({ foo: 'bar' })
        }
      ]
    });
  });

  it('should parse metadata from #meta_data', () => {
    const service = TestBed.inject(VeronaAPIService);
    expect(service.metadata).toEqual({ foo: 'bar' });
  });

  it('should emit vosStartCommand on window message event', done => {
    const service = TestBed.inject(VeronaAPIService);

    service.vosStartCommand.pipe(take(1)).subscribe(cmd => {
      expect(cmd.type).toBe('vosStartCommand');
      expect(cmd.sessionId).toBe('s1');
      done();
    });

    window.dispatchEvent(new MessageEvent('message', {
      source: window.parent,
      data: {
        type: 'vosStartCommand',
        sessionId: 's1',
        variables: [],
        schemerConfig: { directDownloadUrl: '', role: 'super' }
      }
    }));
  });

  ['missing', 'self', 'child'].forEach(sender => {
    it(`should ignore a start command from ${sender} instead of the host`, () => {
      const service = TestBed.inject(VeronaAPIService);
      const start = jasmine.createSpy('start');
      service.sessionID = 'active-session';
      service.vosStartCommand.subscribe(start);
      const child = document.createElement('iframe');
      document.body.appendChild(child);
      try {
        const sources: Record<string, MessageEventSource | null> = {
          missing: null,
          self: window,
          child: child.contentWindow
        };
        window.dispatchEvent(new MessageEvent('message', {
          source: sources[sender],
          origin: window.location.origin,
          data: {
            type: 'vosStartCommand',
            sessionId: 'active-session',
            variables: [],
            schemerConfig: { role: 'super' }
          }
        }));

        expect(start).not.toHaveBeenCalled();
        expect(service.sessionID).toBe('active-session');
      } finally {
        child.remove();
      }
    });
  });

  ['https://studio.example.test', 'null'].forEach(origin => {
    it(`should accept the host with origin ${origin}`, () => {
      const service = TestBed.inject(VeronaAPIService);
      const start = jasmine.createSpy('start');
      service.vosStartCommand.subscribe(start);
      window.dispatchEvent(new MessageEvent('message', {
        source: window.parent,
        origin,
        data: { type: 'vosStartCommand', sessionId: 'host-session' }
      }));

      expect(start).toHaveBeenCalledTimes(1);
      expect(service.sessionID).toBe('host-session');
    });
  });

  it('sendVosReadyNotification should log in standalone mode', () => {
    const service = TestBed.inject(VeronaAPIService);
    const logSpy = spyOn(console, 'log');

    (service as unknown as { isStandalone: () => boolean }).isStandalone = () => true;

    service.sendVosReadyNotification({ a: '1' });

    expect(logSpy).toHaveBeenCalled();
    const payload = logSpy.calls.mostRecent().args[1] as Record<string, unknown>;
    expect(payload['type']).toBe('vosReadyNotification');
    expect(JSON.parse(payload['metadata'] as string)).toEqual({ a: '1' });
  });

  it('should send nested JSON-LD metadata in embedded mode', () => {
    const service = TestBed.inject(VeronaAPIService);
    const postSpy = spyOn(window.parent, 'postMessage');
    (service as unknown as { isStandalone: () => boolean }).isStandalone = () => false;
    const metadata = {
      type: 'SCHEMER',
      specVersion: '4.0',
      metadataVersion: '3.1',
      name: [{ lang: 'de', value: 'IQB-Schemer' }]
    };

    service.sendVosReadyNotification(metadata);

    const payload = postSpy.calls.mostRecent().args[0] as Record<string, unknown>;
    expect(payload['type']).toBe('vosReadyNotification');
    expect(JSON.parse(payload['metadata'] as string)).toEqual(metadata);
  });

  [undefined, null, '', '   ', 123].forEach(sessionId => {
    it(`should ignore a start command with invalid sessionId ${JSON.stringify(sessionId)}`, () => {
      const service = TestBed.inject(VeronaAPIService);
      service.sessionID = 'active-session';
      const start = jasmine.createSpy('start');
      service.vosStartCommand.subscribe(start);

      window.dispatchEvent(new MessageEvent('message', {
        source: window.parent,
        data: { type: 'vosStartCommand', sessionId, variables: [] }
      }));

      expect(start).not.toHaveBeenCalled();
      expect(service.sessionID).toBe('active-session');
    });
  });

  it('keeps the active session and base IDs until a replacement start can be loaded', () => {
    const service = TestBed.inject(VeronaAPIService);
    const post = spyOn(window.parent, 'postMessage');
    (service as unknown as { isStandalone: () => boolean }).isStandalone = () => false;
    const start = jasmine.createSpy('start');
    service.vosStartCommand.subscribe(start);
    const send = (sessionId: string, payload: object) => window.dispatchEvent(new MessageEvent('message', {
      source: window.parent, data: { type: 'vosStartCommand', sessionId, ...payload }
    }));
    send('A', { variables: [{ id: 'a', type: 'STRING' }] });
    [[null], [{}], [{ id: 1, type: 'STRING' }], {}, null].forEach(variables => send('B', { variables }));
    send('B', { variables: [], codingScheme: '{' });
    send('B', { variables: [], codingScheme: '{"version":"3.5","variableCodings":[null]}' });
    expect(start).toHaveBeenCalledTimes(1);
    const scheme = new CodingScheme([
      { id: 'a', sourceType: 'BASE' }, { id: 'd', sourceType: 'COPY_VALUE', deriveSources: ['a'] }
    ]);
    service.sendVosSchemeChangedNotification(scheme);
    expect(post.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({
      sessionId: 'A', derivedVariables: [{ id: 'd', basedOn: ['a'] }]
    }));
    send('B', { variables: [] });
    service.sendVosSchemeChangedNotification(scheme);
    expect(post.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({
      sessionId: 'B', derivedVariables: []
    }));
  });

  it('should ignore webpackOk and webpackClose messages without warning', () => {
    const service = TestBed.inject(VeronaAPIService);
    const warnSpy = spyOn(console, 'warn');

    window.dispatchEvent(new MessageEvent('message', { source: window.parent, data: { type: 'webpackOk' } }));
    window.dispatchEvent(new MessageEvent('message', { source: window.parent, data: { type: 'webpackClose' } }));

    expect(warnSpy).not.toHaveBeenCalled();
    expect(service.sessionID).toBe('');
  });

  it('should warn on unknown message type', () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DOCUMENT,
          useValue: createDocumentWithMetadata({ foo: 'bar' })
        }
      ]
    });

    const service = TestBed.inject(VeronaAPIService);
    const warnSpy = spyOn(console, 'warn');

    window.dispatchEvent(new MessageEvent('message', { source: window.parent, data: { type: 'somethingElse' } }));

    expect(warnSpy).toHaveBeenCalled();
    expect(service.sessionID).toBe('');
  });

  it('sendVosSchemeChangedNotification should postMessage in embedded mode and include sessionId', () => {
    const service = TestBed.inject(VeronaAPIService);
    const postSpy = spyOn(window.parent, 'postMessage');

    (service as unknown as { isStandalone: () => boolean }).isStandalone = () => false;

    // establish sessionId via start command
    window.dispatchEvent(new MessageEvent('message', {
      source: window.parent,
      data: {
        type: 'vosStartCommand',
        sessionId: 's1',
        variables: [],
        schemerConfig: { directDownloadUrl: '', role: 'super' }
      }
    }));

    service.sendVosSchemeChangedNotification(null);

    expect(postSpy).toHaveBeenCalled();
    const payload = postSpy.calls.mostRecent().args[0] as Record<string, unknown>;
    expect(payload['type']).toBe('vosSchemeChangedNotification');
    expect(payload['sessionId']).toBe('s1');
    expect(payload['codingScheme']).toBeDefined();
    expect(payload['derivedVariables']).toEqual([]);
    const timestamp = payload['timeStamp'] as string;
    expect(new Date(timestamp).toISOString()).toBe(timestamp);
    expect(JSON.parse(payload['codingScheme'] as string).version).toBe('3.6');
    expect(payload['codingSchemeType']).toBe('iqb@3.6');
  });

  it('uses the current host list for base sources, including when a later start clears or omits it', () => {
    const service = TestBed.inject(VeronaAPIService);
    const post = spyOn(window.parent, 'postMessage');
    (service as unknown as { isStandalone: () => boolean }).isStandalone = () => false;
    const scheme = new CodingScheme([
      { id: 'a', sourceType: 'BASE' }, { id: 'gone', sourceType: 'BASE', alias: 'old' },
      { id: 'd1', sourceType: 'COPY_VALUE', deriveSources: ['old'] },
      { id: 'd2', sourceType: 'COPY_VALUE', deriveSources: ['d1'] },
      { id: 'ok', sourceType: 'COPY_VALUE', deriveSources: ['a'] }
    ]);
    const notify = (variables?: { id: string }[]) => {
      window.dispatchEvent(new MessageEvent('message', {
        source: window.parent,
        data: {
          type: 'vosStartCommand', sessionId: 'host', variables: variables?.map(v => ({ ...v, type: 'STRING' }))
        }
      }));
      service.sendVosSchemeChangedNotification(scheme);
      return post.calls.mostRecent().args[0].derivedVariables;
    };
    expect(notify([{ id: 'a' }])).toEqual([{ id: 'ok', basedOn: ['a'] }]);
    expect(notify([])).toEqual([]);
    expect(notify()).toEqual([
      { id: 'd1', basedOn: ['gone'] }, { id: 'd2', basedOn: ['gone'] }, { id: 'ok', basedOn: ['a'] }
    ]);
  });

  it('supplements host-only bases and states without overriding activated bases or resolving conflicts', () => {
    const service = TestBed.inject(VeronaAPIService);
    const post = spyOn(window.parent, 'postMessage');
    const scheme = new CodingScheme({
      version: '3.6',
      variableCodings: [
        {
          id: 'a', alias: 'old', sourceType: 'BASE', page: 'p2'
        },
        { id: 'activated', sourceType: 'BASE' },
        { id: 'collision', sourceType: 'COPY_VALUE', deriveSources: ['a'] },
        { id: 'child', sourceType: 'COPY_VALUE', deriveSources: ['collision'] },
        { id: 'sum', sourceType: 'SUM_SCORE', deriveSources: ['b', 'old', 'state', 'b', 'activated'] }
      ]
    });
    const before = scheme.toString();
    service.vosStartCommand.pipe(take(1)).subscribe(start => {
      service.sendVosSchemeChangedNotification(start.scheme, 'load', start.sources);
      expect(start.scheme.toString()).toBe(before);
    });
    window.dispatchEvent(new MessageEvent('message', {
      source: window.parent,
      data: {
        type: 'vosStartCommand',
        sessionId: 'load',
        codingScheme: before,
        variables: [
          { id: 'a', alias: 'new', type: 'INTEGER' }, { id: 'b', type: 'INTEGER' },
          { id: 'state', type: 'NO_VALUE' }, { id: 'activated', type: 'NO_VALUE' }, { id: 'collision', type: 'STRING' }
        ]
      }
    }));
    const message = post.calls.mostRecent().args[0];
    expect(message.derivedVariables).toEqual([{ id: 'sum', basedOn: ['b', 'a', 'activated'] }]);
    expect(message.variables[0].page).toBe('p2');
    expect(message.codingScheme).toBeUndefined();
    expect(message.codingSchemeType).toBeUndefined();
  });

  it('should not send scheme changes without a host session', () => {
    const service = TestBed.inject(VeronaAPIService);
    const postSpy = spyOn(window.parent, 'postMessage');
    (service as unknown as { isStandalone: () => boolean }).isStandalone = () => false;

    service.sendVosSchemeChangedNotification(null);

    expect(postSpy).not.toHaveBeenCalled();
  });
});
