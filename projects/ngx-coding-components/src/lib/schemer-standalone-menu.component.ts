import {
  Component, ElementRef, EventEmitter, Input, Output, OnChanges, OnDestroy, signal
} from '@angular/core';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenuTrigger, MatMenu, MatMenuItem } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatFabButton } from '@angular/material/button';
import { TranslateModule } from '@ngx-translate/core';
import {
  CodingScheme,
  CodingSchemeVersionMajor,
  CodingSchemeVersionMinor
} from '@iqbspecs/coding-scheme';
import type { LegacyVariableInfo, VariableInfoInput } from '@iqb/responses/variable-info';
import { FileService } from './services/file.service';
import { DialogContext } from './services/dialog-context';
import { UserRoleType } from './services/schemer.service';

// A file can contain either generation, independently of the host's installed peer.
const legacyTypes: readonly LegacyVariableInfo['type'][] = [
  'string', 'integer', 'number', 'boolean', 'attachment', 'json', 'no-value', 'coded'
];
const legacyFormats: readonly LegacyVariableInfo['format'][] = [
  '', 'text-selection', 'image', 'capture-image', 'audio', 'ggb-file', 'non-negative',
  'latex', 'math-ml', 'math-table', 'math-text-mix', 'ggb-variable'
];

function isCompleteLegacyVariable(variable: VariableInfoInput): variable is LegacyVariableInfo {
  return legacyTypes.some(type => type === variable?.type) &&
    legacyFormats.some(format => format === variable.format) &&
    typeof variable.multiple === 'boolean' && typeof variable.nullable === 'boolean' &&
    Array.isArray(variable.values) && variable.values.every(value => typeof value.label === 'string') &&
    Array.isArray(variable.valuePositionLabels);
}

function asLegacyVariable(variable: VariableInfoInput): LegacyVariableInfo | undefined {
  const type = legacyTypes.find(candidate => candidate === variable?.type);
  const format = legacyFormats.find(candidate => candidate === (variable?.format ?? ''));
  if (!type || format === undefined) return undefined;
  return {
    ...variable,
    type,
    format,
    multiple: variable.multiple ?? false,
    nullable: variable.nullable ?? false,
    values: (variable.values ?? []).map(value => ({ ...value, label: value.label ?? '' })),
    valuePositionLabels: [...(variable.valuePositionLabels ?? [])]
  };
}

function asLegacyList(variables: VariableInfoInput[] | null): LegacyVariableInfo[] | null | undefined {
  if (variables === null || variables.every(isCompleteLegacyVariable)) return variables;
  const legacy = variables.map(asLegacyVariable);
  return legacy.every(variable => variable !== undefined) ? legacy : undefined;
}

@Component({
  selector: 'schemer-standalone-menu',
  template: `
    <button
      mat-fab
      [matMenuTriggerFor]="menu"
      [matTooltip]="'varList.load-save-user-role' | translate"
      matTooltipPosition="above"
    >
      <mat-icon>menu</mat-icon>
    </button>

    <mat-menu #menu="matMenu">
      <button mat-menu-item (click)="loadVariables()">
        <mat-icon>input</mat-icon>{{ 'varList.load-variables' | translate }}
      </button>
      <mat-divider></mat-divider>
      <button mat-menu-item (click)="loadCodingScheme()">
        <mat-icon>input</mat-icon>{{ 'varList.load-coding-scheme' | translate }}
      </button>
      <button mat-menu-item (click)="saveCodingScheme()">
        <mat-icon>get_app</mat-icon
        >{{ 'varList.save-coding-scheme' | translate }}
      </button>
      <mat-divider></mat-divider>
      <button
        mat-menu-item
        (click)="this.userRoleChanged.emit('RO')"
        [disabled]="userRole === 'RO'"
      >
        @if (userRole === 'RO') {
        <mat-icon>check</mat-icon>
        } {{ 'varList.role.ro' | translate }}
      </button>
      <button
        mat-menu-item
        (click)="this.userRoleChanged.emit('RW_MINIMAL')"
        [disabled]="userRole === 'RW_MINIMAL'"
      >
        @if (userRole === 'RW_MINIMAL') {
        <mat-icon>check</mat-icon>
        } {{ 'varList.role.rw-minimal' | translate }}
      </button>
      <button
        mat-menu-item
        (click)="this.userRoleChanged.emit('RW_MAXIMAL')"
        [disabled]="userRole === 'RW_MAXIMAL'"
      >
        @if (userRole === 'RW_MAXIMAL') {
        <mat-icon>check</mat-icon>
        } {{ 'varList.role.rw-maximal' | translate }}
      </button>
    </mat-menu>
    @if (incompatibleImport()) {
      <p role="alert">{{ 'varList.incompatible-import' | translate }}</p>
    }
  `,
  styles: [
    '.mat-mdc-fab {z-index: 999; position: absolute; top: 4px; right: 8px}'
  ],
  standalone: true,
  imports: [
    MatFabButton,
    MatTooltipModule,
    MatMenuTrigger,
    MatIcon,
    MatMenu,
    MatMenuItem,
    MatDivider,
    TranslateModule
  ]
})
export class SchemerStandaloneMenuComponent implements OnChanges, OnDestroy {
  private readonly dialogContext = new DialogContext(() => [
    this.codingScheme, this.varList, this.userRole
  ]);

  constructor(element?: ElementRef<HTMLElement>) {
    // Angular Elements subscribes to all outputs, even without DOM listeners.
    const host = element?.nativeElement;
    if (host?.ownerDocument?.defaultView?.customElements?.get(host.localName)) this.variableImportMode = 'legacy';
  }

  ngOnChanges(): void {
    this.dialogContext.invalidate();
    this.incompatibleImport.set(false);
  }

  ngOnDestroy(): void {
    this.dialogContext.destroy();
  }

  readonly incompatibleImport = signal(false);
  @Input() variableImportMode?: 'legacy' | 'all';
  @Input() codingScheme: CodingScheme | null = null;
  @Input() varList: VariableInfoInput[] = [];
  @Input() userRole: UserRoleType = 'RW_MAXIMAL';
  @Output() userRoleChanged = new EventEmitter<UserRoleType>();
  @Output() codingSchemeChanged = new EventEmitter<CodingScheme | null>();
  @Output() varListChanged = new EventEmitter<LegacyVariableInfo[] | null>();
  @Output() varListImported = new EventEmitter<VariableInfoInput[] | null>();

  saveCodingScheme(): void {
    const payload = {
      variableCodings: this.codingScheme?.variableCodings ?? [],
      version: `${CodingSchemeVersionMajor}.${CodingSchemeVersionMinor}`
    };
    FileService.saveToFile(
      JSON.stringify(payload, null, 2),
      'coding-scheme.json'
    );
  }

  async loadVariables(): Promise<void> {
    const isCurrent = this.dialogContext.capture();
    const variables: VariableInfoInput[] | null = JSON.parse(await FileService.loadFile(['.json']));
    if (!isCurrent()) return;
    const legacy = asLegacyList(variables);
    if (legacy === undefined) {
      const acceptsRaw = this.variableImportMode === 'all' ||
        (this.variableImportMode === undefined && this.varListImported.observed);
      if (!acceptsRaw) {
        this.incompatibleImport.set(true);
        return;
      }
    }

    this.incompatibleImport.set(false);
    this.varList = variables ?? [];
    if (legacy !== undefined) this.varListChanged.emit(legacy);
    this.varListImported.emit(variables);
  }

  async loadCodingScheme(): Promise<void> {
    const isCurrent = this.dialogContext.capture();
    const codingsParsed = JSON.parse(await FileService.loadFile(['.json']));
    if (!isCurrent()) return;
    let variableCodings = [];
    if (Array.isArray(codingsParsed?.variableCodings)) {
      variableCodings = codingsParsed.variableCodings;
    } else if (Array.isArray(codingsParsed)) {
      variableCodings = codingsParsed;
    }

    this.codingScheme = new CodingScheme(variableCodings);
    this.codingSchemeChanged.emit(this.codingScheme);
  }
}
