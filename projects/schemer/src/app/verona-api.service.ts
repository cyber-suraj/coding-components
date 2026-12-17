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
    // Match each stored base once, retaining activated types and exposing duplicate IDs.
    const stored = new Set(scheme.variableCodings
      .filter(c => c.sourceType === 'BASE' || c.sourceType === 'BASE_NO_VALUE')
      .map(c => c.id));
    const extra = variables?.filter(v => !stored.delete(v.id)).map(createBaseCoding) || [];
    const sources = [...scheme.variableCodings, ...extra];
    return {
      ...message, scheme, versionStatus, sources
    };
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
  private baseIds?: Set<string>;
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
      const baseIds = start.variables && new Set(start.variables.map(v => v.id));
      this.sessionID = start.sessionId;
      this.baseIds = baseIds;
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

  sendVosSchemeChangedNotification(
    scheme: CodingScheme | null,
    mode: 'edit' | 'load' = 'edit',
    sources = scheme?.variableCodings || []
  ): void {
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
      derivedVariables: analyzeDerivedSources(sources, this.baseIds).derivedVariables,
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
