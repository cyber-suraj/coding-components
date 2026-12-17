import {
  Component, OnDestroy, OnInit, signal
} from '@angular/core';
import { Subject, takeUntil } from 'rxjs';

import { createBaseCoding } from '@ngx-coding-components/services/schemer-varlist-utils';
import { indexCodings, sourceIds } from '@ngx-coding-components/services/derived-variable-sources';
import { remapSolverExpression } from '@ngx-coding-components/services/orphan-coding-resolution';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import {
  SchemerStandaloneMenuComponent
} from '@ngx-coding-components/schemer-standalone-menu.component';
import { UserRoleType } from '@ngx-coding-components/services/schemer.service';
import { analyzeVariableIdentifiers } from '@ngx-coding-components/services/schemer-identifier-validation';
import {
  MessageDialogComponent,
  MessageDialogData, MessageType
} from '@ngx-coding-components/dialogs/message-dialog.component';
import { SchemerComponent } from '@ngx-coding-components/schemer/schemer.component';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { VariableInfoInput } from '@iqb/responses/variable-info';
import { CodingScheme, CodingSchemeVersionMajor, CodingSchemeVersionMinor } from '@iqbspecs/coding-scheme';
import { VeronaAPIService } from './verona-api.service';

function syncHostVariables(
  variables: VariableInfoInput[], scheme: CodingScheme, codings: CodingScheme['variableCodings']
) {
  if (!variables.length) return variables;
  // SOLVER looks up aliases before IDs. Capture the old names before adding host-only bases.
  const storedNames = scheme.variableCodings.map(({ id, alias }) => ({ id, alias }));
  const byId = indexCodings(codings, 'id');
  const aliases = indexCodings(codings, 'alias');
  const unresolved = new Set<string>();
  const hostNames = new Map(variables.map(v => [v.id, v.alias || v.id]));
  // Pin references to renamed aliases while the original names are still available.
  codings.forEach(coding => {
    const refs = sourceIds(coding.deriveSources);
    refs.forEach((ref, i) => {
      if (byId.has(ref)) return;
      const source = aliases.get(ref);
      if (!source) unresolved.add(ref);
      else if (hostNames.has(source.id) && hostNames.get(source.id) !== ref) refs[i] = source.id;
    });
  });
  // A reused alias must not silently bind a previously missing or ambiguous reference.
  const editorVariables = unresolved.size ? variables.map(v => (
    v.alias && unresolved.has(v.alias) ? { ...v, alias: v.id } : v
  )) : variables;
  editorVariables.forEach(v => {
    const base = byId.get(v.id);
    if (base) base.alias = v.alias || v.id;
  });
  codings.forEach(coding => {
    const params = coding.sourceParameters;
    if (coding.sourceType !== 'SOLVER' || typeof params?.solverExpression !== 'string') return;
    const expression = remapSolverExpression(params.solverExpression, storedNames, codings);
    if (expression !== null) params.solverExpression = expression;
  });
  scheme.variableCodings = codings;
  return editorVariables;
}

@Component({
  selector: 'app-root',
  template: `
    <iqb-schemer class="coder-body"
                 [class.standalone]="isStandalone"
                 [varList]="varList()"
                 [codingScheme]="codings()"
                 [userRole]="userRole()"
                 (codingSchemeChanged)="emitCodingSchemeChanged()"
    ></iqb-schemer>
    @if (isStandalone) {
      <schemer-standalone-menu
        [varList]="varList()"
        [userRole]="userRole()"
        [codingScheme]="codings()"
        (userRoleChanged)="setUserRole($event)"
        (varListImported)="setNewVarlist($event)"
        (codingSchemeChanged)="setNewCodingScheme($event)"
        [style.height.px]="0"></schemer-standalone-menu>
    }
  `,
  styles: [
    `
      .coder-body {
        box-sizing: border-box;
        position: absolute;
        width: 100%;
        height: 100%;
        top: 0;
        bottom: 0;
        padding: 0;
        margin: 0;
        flex-direction: row;
        justify-content: space-between;
        align-items: stretch;
      }

      .coder-body.standalone {
        padding-top: 64px;
      }
    `
  ],
  standalone: true,
  imports: [SchemerComponent, SchemerStandaloneMenuComponent, MatTooltipModule]
})
export class AppComponent implements OnInit, OnDestroy {
  private ngUnsubscribe = new Subject<void>();
  isStandalone: boolean = window === window.parent;
  readonly varList = signal<VariableInfoInput[]>([]);
  readonly codings = signal<CodingScheme | null>(null);
  readonly userRole = signal<UserRoleType>('RW_MAXIMAL');
  title = 'schemer';
  constructor(
    private veronaAPIService: VeronaAPIService,
    private messageDialog: MatDialog,
    private translate: TranslateService
  ) { }

  ngOnInit(): void {
    this.veronaAPIService.sendVosReadyNotification(this.veronaAPIService.metadata);
    this.veronaAPIService.vosStartCommand
      .pipe(takeUntil(this.ngUnsubscribe))
      .subscribe(message => {
        const variables = message.variables || [];
        const { scheme: codings, versionStatus: compareVersionResult } = message;
        this.codings.set(codings);
        if (compareVersionResult !== 'OK') {
          let messageTextKey = 'schemer.version-mismatch.major-less';
          if (compareVersionResult === 'MINOR_GREATER') {
            messageTextKey = 'schemer.version-mismatch.minor-greater';
          } else if (compareVersionResult === 'MAJOR_GREATER') {
            messageTextKey = 'schemer.version-mismatch.major-greater';
          }
          this.messageDialog.open(MessageDialogComponent, {
            width: '400px',
            data: <MessageDialogData>{
              title: this.translate.instant('schemer.version-mismatch.title'),
              content: this.translate.instant('schemer.version-mismatch.content', {
                mismatch: this.translate.instant(messageTextKey),
                major: CodingSchemeVersionMajor,
                minor: CodingSchemeVersionMinor
              }),
              closeButtonLabel: this.translate.instant('close'),
              type: MessageType.warning
            }
          });
        }
        // Report stored references before the editor synchronizes aliases with the host.
        const mode = compareVersionResult === 'OK' ? 'load' : 'edit';
        this.veronaAPIService.sendVosSchemeChangedNotification(codings, mode, message.sources);
        // Conflict recovery needs the original identifiers until the user decides.
        if (analyzeVariableIdentifiers(variables, codings.variableCodings).hasProblems) {
          this.varList.set(variables);
        } else {
          this.varList.set(syncHostVariables(variables, codings, message.sources));
        }
        const role = message.schemerConfig?.role;
        if (role) {
          let userRole: UserRoleType = 'RW_MAXIMAL';
          if (role !== 'super') {
            userRole = ['guest', 'commenter'].includes(role) ? 'RO' : 'RW_MINIMAL';
          }
          this.userRole.set(userRole);
        }
      });
  }

  emitCodingSchemeChanged() {
    this.veronaAPIService.sendVosSchemeChangedNotification(this.codings());
  }

  setNewVarlist(varList: VariableInfoInput[] | null) {
    if (varList) {
      this.varList.set(varList);
      const variableCodings = varList.map(createBaseCoding);
      this.codings.set(new CodingScheme(variableCodings));
    }
  }

  setNewCodingScheme(codings: CodingScheme | null) {
    if (codings) this.codings.set(codings);
  }

  setUserRole(newRole: UserRoleType) {
    this.userRole.set(newRole);
  }

  ngOnDestroy(): void {
    this.ngUnsubscribe.next();
    this.ngUnsubscribe.complete();
  }
}
