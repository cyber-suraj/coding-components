import { Inject, Injectable } from '@angular/core';
import { fromEvent, Observable, Subject } from 'rxjs';
import { DOCUMENT } from '@angular/common';
import {
  CodingScheme,
  CodingSchemeVersionMajor,
  CodingSchemeVersionMinor
} from '@iqbspecs/coding-scheme';
import type { VariableInfoInput } from '@iqb/responses/variable-info';
import { createBaseCoding } from '@ngx-coding-components/services/schemer-varlist-utils';
import { analyzeDerivedSources, DerivedVariable } from '@ngx-coding-components/services/derived-variable-sources';

export interface VariableInfoShort {
  id: string,
  alias: string,
  label: string,
  page: string
}

// Parse before replacing the active session. A rejected start must leave the editor and its host ID together.
export function prepareStartCommand(message: VosStartCommand) {
  const { variables, codingScheme } = message;
  if (variables !== undefined && (!Array.isArray(variables) ||
      !Array.from(variables).every(v => v && typeof v.id === 'string' && typeof v.type === 'string'))) return null;
  if (codingScheme != null && typeof codingScheme !== 'string') return null;
  try {
    const input: unknown = codingScheme ? JSON.parse(codingScheme) : [];
    if (!input || typeof input !== 'object') return null;
    if ('variableCodings' in input && !Array.isArray(input.variableCodings)) return null;
    const versionStatus = codingScheme ? CodingScheme.checkVersion(input) : 'OK';
    const scheme = new CodingScheme(input);
    if (!scheme.variableCodings.every(c => typeof c.id === 'string')) return null;
    return { ...message, scheme, versionStatus };
  } catch {
    return null;
  }
}

type PreparedStart = NonNullable<ReturnType<typeof prepareStartCommand>>;

@Injectable({
  providedIn: 'root'
})
export class VeronaAPIService {
  sessionID: string = '';
  metadata: Record<string, unknown> = {};
  private hostBases?: CodingScheme['variableCodings'];
  private _vosStartCommand = new Subject<PreparedStart>();

  // eslint-disable-next-line class-methods-use-this
  private isStandalone = (): boolean => window === window.parent;

  constructor(@Inject(DOCUMENT) private document: Document) {
    const metadata: string | null | undefined = document.getElementById('meta_data')?.textContent;
    if (metadata) {
      this.metadata = JSON.parse(metadata);
    }
    fromEvent<MessageEvent>(window, 'message')
      .subscribe((event): void => {
        // Window identity also works when the host or module has an opaque origin.
        if (event.source !== window.parent) return;
        this.handleMessage(event.data);
      });
  }

  private handleMessage(messageData: unknown): void {
    if (!messageData || typeof messageData !== 'object' || !('type' in messageData)) return;
    const message = messageData as VosStartCommand;
    if (message.type === 'vosStartCommand') {
      if (typeof message.sessionId !== 'string' || !message.sessionId.trim()) return;
      const start = prepareStartCommand(message);
      if (!start) return;
      this.sessionID = start.sessionId;
      this.hostBases = start.variables?.map(createBaseCoding);
      this._vosStartCommand.next(start);
    } else if (['webpackOk', 'webpackClose'].indexOf(message.type) < 0) {
      // eslint-disable-next-line no-console
      console.warn('Unknown message type:', message.type);
    }
  }

  private send(message: Record<string, string> | VosSchemeChangedData): void {
    // prevent posts in local (dev) mode
    if (!this.isStandalone()) {
      window.parent.postMessage(message, '*');
    } else {
      // eslint-disable-next-line no-console
      console.log('PostMessage to parent ignored (standalone mode):', message);
    }
  }

  sendVosReadyNotification(metaData: Record<string, unknown>): void {
    this.send({
      type: 'vosReadyNotification',
      metadata: JSON.stringify(metaData)
    });
  }

  private getDerivedVariables(codings: CodingScheme['variableCodings']): DerivedVariable[] {
    if (!this.hostBases) return analyzeDerivedSources(codings).derivedVariables;

    // A host can supply bases missing from the stored scheme. Include them only
    // in the analysis, even when an identifier conflict blocks editor setup.
    const available = new Set(this.hostBases.map(v => v.id));
    const states = new Set(this.hostBases.filter(v => v.sourceType === 'BASE_NO_VALUE').map(v => v.id));
    const stored = new Set<string>();
    const sources = codings.map(c => {
      if (c.sourceType !== 'BASE' && c.sourceType !== 'BASE_NO_VALUE') return c;
      stored.add(c.id);
      return states.has(c.id) ? { ...c, sourceType: 'BASE_NO_VALUE' as const } : c;
    });
    // Match each stored base once. Duplicate host IDs must remain ambiguous.
    this.hostBases.forEach(v => {
      if (!stored.delete(v.id)) sources.push(v);
    });
    return analyzeDerivedSources(sources, available).derivedVariables;
  }

  sendVosSchemeChangedNotification(scheme: CodingScheme | null, mode: 'edit' | 'load' = 'edit'): void {
    if (!this.sessionID) return;
    const newScheme = {
      variableCodings: scheme ? scheme.variableCodings : [],
      version: `${CodingSchemeVersionMajor}.${CodingSchemeVersionMinor}`
    };
    this.send({
      type: 'vosSchemeChangedNotification',
      sessionId: this.sessionID,
      timeStamp: new Date().toISOString(),
      // Studio and Kodierbox treat a serialized scheme as an edit.
      ...(mode === 'edit' ? {
        codingScheme: JSON.stringify(newScheme),
        codingSchemeType: `iqb@${CodingSchemeVersionMajor}.${CodingSchemeVersionMinor}`
      } : {}),
      derivedVariables: this.getDerivedVariables(newScheme.variableCodings),
      variables: newScheme.variableCodings.map(c => ({
        id: c.id,
        alias: c.alias || c.id,
        label: c.label || '',
        page: c.page || ''
      }))
    });
  }

  get vosStartCommand(): Observable<PreparedStart> {
    return this._vosStartCommand.asObservable();
  }
}

export interface VosStartCommandConfig {
  sharedParameters?: { key: string; value?: string }[],
  directDownloadUrl?: string,
  role?: 'guest' | 'commenter' | 'developer' | 'maintainer' | 'super';
}

export interface VosStartCommand {
  type: 'vosStartCommand'
  sessionId: string,
  codingScheme?: string,
  codingSchemeType?: string,
  variables?: VariableInfoInput[],
  schemerConfig?: VosStartCommandConfig
}

export interface VosSchemeChangedData {
  type: 'vosSchemeChangedNotification'
  sessionId: string,
  timeStamp: string,
  codingScheme?: string,
  codingSchemeType?: string,
  derivedVariables: DerivedVariable[],
  variables: VariableInfoShort[]
}
