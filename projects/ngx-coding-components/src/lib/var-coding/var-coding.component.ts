import {
  ChangeDetectorRef,
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  OnInit,
  Output,
  SimpleChanges
} from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService, TranslateModule } from '@ngx-translate/core';
import { CodingSchemeProblem, CodingToTextMode } from '@iqb/responses';
import { BehaviorSubject, Subscription } from 'rxjs';
import {
  MatCard,
  MatCardSubtitle,
  MatCardContent
} from '@angular/material/card';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatMenuTrigger, MatMenu, MatMenuItem } from '@angular/material/menu';
import { ReactiveFormsModule, FormsModule } from '@angular/forms';
import { MatInput } from '@angular/material/input';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import {
  MatButtonToggle,
  MatButtonToggleGroup
} from '@angular/material/button-toggle';
import { MatDivider } from '@angular/material/divider';
import { CodingFactory } from '@iqb/responses/coding-factory';
import {
  VariableCodingData,
  SourceProcessingType,
  CodeType
} from '@iqbspecs/coding-scheme/coding-scheme.interface';
import type { VariableInfoInput } from '@iqb/responses/variable-info';
import { sourceIds } from '../services/derived-variable-sources';
import {
  ConfirmDialogComponent,
  ConfirmDialogData
} from '../dialogs/confirm-dialog.component';
import { SchemerService, UserRoleType } from '../services/schemer.service';
import { DialogContext } from '../services/dialog-context';
import { sourceProcessingLabelKey } from '../services/source-processing-label';
import { ensureResidualAutoManualInstruction } from '../services/schemer-code-ops';
import {
  GenerateCodingDialogComponent,
  GeneratedCodingData
} from './dialogs/generate-coding-dialog.component';
import {
  ShowCodingData,
  ShowCodingDialogComponent
} from '../dialogs/show-coding-dialog.component';
import { RichTextEditDialogComponent } from '../rich-text-editor/rich-text-edit-dialog.component';
import { sanitizeManualInstruction } from '../rich-text-editor/manual-instruction-sanitizer';
import { renderManualInstructionMath } from '../rich-text-editor/manual-instruction-math';
import { CodesTitleComponent } from './codes-title.component';

import {
  MessageDialogComponent,
  MessageDialogData,
  MessageType
} from '../dialogs/message-dialog.component';
import { SingleCodeComponent } from './single-code.component';
import { VariableAliasPipe } from '../pipes/variable-alias.pipe';
import {
  EditSourceParametersDialog,
  EditSourceParametersDialogData
} from './dialogs/edit-source-parameters-dialog.component';
import { validateVariableCodingChange } from '../services/schemer-identifier-validation';

@Component({
  selector: 'var-coding',
  templateUrl: './var-coding.component.html',
  styleUrls: ['./var-coding.component.scss'],
  standalone: true,
  imports: [
    MatFormField,
    MatLabel,
    MatInput,
    ReactiveFormsModule,
    FormsModule,
    MatMenuTrigger,
    MatIcon,
    MatIconButton,
    MatMenu,
    MatMenuItem,
    MatTooltipModule,
    MatCard,
    MatCardSubtitle,
    MatCardContent,
    TranslateModule,
    MatButtonToggleGroup,
    MatButtonToggle,
    MatDivider,
    CodesTitleComponent,
    SingleCodeComponent,
    VariableAliasPipe,
    MatButton
  ]
})
export class VarCodingComponent implements OnInit, OnDestroy, OnChanges {
  @Output() varCodingChanged = new EventEmitter<VariableCodingData | null>();
  @Input() userRole: UserRoleType = 'RW_MAXIMAL';
  _varCoding: VariableCodingData | null = null;
  private readonly dialogContext = new DialogContext(() => [
    this.schemerService.codingScheme, this.schemerService.userRole, this.varCoding
  ]);

  @Input()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  set varCoding(value: VariableCodingData | null) {
    if (value !== this._varCoding) this.dialogContext.invalidate();
    this._varCoding = value;
    this.applySolverResidualAutoInstructionDefault();
    this.updateHasResidualAutoCode();
    this.updateHasIntendedIncompleteAutoCode();
  }

  get varCoding(): VariableCodingData | null {
    return this._varCoding;
  }

  get sources(): string[] {
    return sourceIds(this.varCoding?.deriveSources);
  }

  get missingSources(): string[] {
    const scheme = this.schemerService.codingScheme;
    if (!this.varCoding || !scheme || this.varCoding.sourceType === 'BASE' ||
      this.varCoding.sourceType === 'BASE_NO_VALUE') return [];
    const availableIds = new Set(scheme.variableCodings.map(coding => coding.id));
    return this.sources.filter(source => !availableIds.has(source));
  }

  private static hasManualInstructionContent(html: string): boolean {
    const template = document.createElement('template');
    template.innerHTML = sanitizeManualInstruction(html);
    return Boolean(
      template.content.textContent?.replace(/[\s\u200B-\u200D\uFEFF]/g, '') ||
      template.content.querySelector('img, .iqb-math-formula, math')
    );
  }

  lastChangeFrom$ = new BehaviorSubject<string>('init');
  lastChangeFromSubscription: Subscription | null = null;
  varInfo: VariableInfoInput | undefined;
  hasResidualAutoCode = false;
  hasIntendedIncompleteAutoCode = false;

  constructor(
    public schemerService: SchemerService,
    private sanitizer: DomSanitizer,
    private translateService: TranslateService,
    private editTextDialog: MatDialog,
    private showCodingDialog: MatDialog,
    private confirmDialog: MatDialog,
    private generateCodingDialog: MatDialog,
    private messageDialog: MatDialog,
    private editSourceParametersDialog: MatDialog,
    private changeDetector: ChangeDetectorRef
  ) {}

  ngOnInit() {
    this.lastChangeFromSubscription = this.lastChangeFrom$
      .subscribe(source => {
        this.changeDetector.markForCheck();
        if (source !== 'init') {
          this.updateHasResidualAutoCode();
          this.updateHasIntendedIncompleteAutoCode();
          this.varCodingChanged.emit(this.varCoding);
        }
      });
  }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['userRole']) this.dialogContext.invalidate();
    this.updateVarInfo();
  }

  updateVarInfo() {
    this.varInfo = this.varCoding ?
      this.schemerService.getVarInfoByCoding(this.varCoding) :
      undefined;
  }

  updateHasResidualAutoCode() {
    this.hasResidualAutoCode = this.varCoding ?
      !!(this.varCoding.codes || []).find(c => c.type === 'RESIDUAL_AUTO') :
      false;
  }

  updateHasIntendedIncompleteAutoCode() {
    this.hasIntendedIncompleteAutoCode = this.varCoding ?
      !!(this.varCoding.codes || []).find(
        c => c.type === 'INTENDED_INCOMPLETE'
      ) :
      false;
  }

  applySolverResidualAutoInstructionDefault() {
    if (this.varCoding?.sourceType === 'SOLVER') {
      (this.varCoding.codes || []).forEach(ensureResidualAutoManualInstruction);
    }
  }

  getSanitizedText(text: string): SafeHtml {
    return this.sanitizer.bypassSecurityTrustHtml(
      renderManualInstructionMath(text)
    );
  }

  editTextDialog_manualInstruction(): void {
    if (this.varCoding) {
      const dialogRef = this.editTextDialog.open(RichTextEditDialogComponent, {
        width: '1100px',
        data: {
          title: this.translateService.instant(
            'manual-instruction.coding.prompt-edit'
          ),
          content: this.varCoding.manualInstruction || '',
          defaultFontSize: 20,
          editorHeightPx: 400
        },
        autoFocus: false
      });
      this.dialogContext.afterClosed(dialogRef).subscribe(dialogResult => {
        this.changeDetector.markForCheck();
        if (typeof dialogResult === 'string' && this.varCoding) {
          this.varCoding.manualInstruction = dialogResult;
          this.varCodingChanged.emit(this.varCoding);
        }
      });
    }
  }

  wipeInstructions() {
    if (this.varCoding) {
      this.varCoding.manualInstruction = '';
      this.varCodingChanged.emit(this.varCoding);
    }
  }

  codingAsText() {
    if (this.varCoding) {
      const deriveSourcesAliases = this.sources.map(
        ds => this.schemerService.getVariableAliasById(ds)
      );
      const dialogRef = this.showCodingDialog.open(ShowCodingDialogComponent, {
        width: '1000px',
        data: <ShowCodingData>{
          varCoding: { ...this.varCoding, deriveSources: deriveSourcesAliases },
          mode: this.schemerService.codingToTextMode
        }
      });
      this.dialogContext.afterClosed(dialogRef).subscribe(dialogResult => {
        this.changeDetector.markForCheck();
        if (typeof dialogResult === 'string') {
          this.schemerService.setCodingToTextMode(
            dialogResult as CodingToTextMode
          );
        }
      });
    }
  }

  deactivateBaseVar() {
    if (this.schemerService.codingScheme) {
      if (
        this.schemerService.codingScheme.variableCodings.filter(
          c => c.sourceType === 'BASE'
        ).length > 1
      ) {
        const dialogRef = this.confirmDialog.open(ConfirmDialogComponent, {
          width: '400px',
          data: <ConfirmDialogData>{
            title: `Deaktiviere Variable '${
              this.varCoding?.alias || this.varCoding?.id
            }'`,
            content:
              'Es werden die vorhandenen Kodierungen entfernt und die Basisvariable deaktiviert.',
            confirmButtonLabel: 'Deaktivieren',
            showCancel: true
          }
        });
        this.dialogContext.afterClosed(dialogRef).subscribe(result => {
          this.changeDetector.markForCheck();
          if (result === true && this.schemerService.codingScheme) {
            if (this.varCoding && this.varCoding.sourceType === 'BASE') {
              this.schemerService.codingScheme.variableCodings =
                this.schemerService.codingScheme.variableCodings.filter(
                  c => c.id !== this.varCoding?.id
                );
              const noValueVarCoding = CodingFactory.createBaseCodingVariable(
                this.varCoding.id,
                'BASE_NO_VALUE'
              );
              this.schemerService.codingScheme.variableCodings.push(
                noValueVarCoding
              );
              this.varCodingChanged.emit(noValueVarCoding);
              this.varCoding = null;
            }
          }
        });
      }
    }
  }

  smartSchemer(event: MouseEvent) {
    if (this.varCoding) {
      if (event.ctrlKey) {
        if (this.schemerService.codingScheme && this.varCoding) {
          (this.varCoding?.codes || []).forEach(c => {
            if (!c.type || c.type === 'UNSET') {
              if (/teilw/i.exec(c.label || '')) {
                c.label = '';
                c.type = 'PARTIAL_CREDIT';
              } else if (/richtig/i.exec(c.label || '')) {
                c.label = '';
                c.type = 'FULL_CREDIT';
              } else if (/falsch/i.exec(c.label || '')) {
                c.label = '';
                c.type = 'NO_CREDIT';
              }
            }
          });
          this.schemerService.sortCodes(this.varCoding?.codes || [], true);
          this.varCodingChanged.emit(this.varCoding);
        }
      } else {
        const dialogRef = this.generateCodingDialog.open(
          GenerateCodingDialogComponent,
          {
            width: '1000px',
            data: this.varInfo
          }
        );
        this.dialogContext.afterClosed(dialogRef).subscribe(dialogResult => {
          this.changeDetector.markForCheck();
          if (
            typeof dialogResult !== 'undefined' &&
            dialogResult !== false &&
            dialogResult !== null &&
            this.varCoding
          ) {
            const newCoding = dialogResult as GeneratedCodingData;

            Object.assign(this.varCoding, {
              processing: newCoding.processing,
              fragmenting: newCoding.fragmenting,
              manualInstruction: VarCodingComponent.hasManualInstructionContent(
                this.varCoding.manualInstruction || ''
              ) ? this.varCoding.manualInstruction :
                newCoding.manualInstruction || '',
              codeModel: newCoding.codeModel,
              codes: newCoding.codes
            });

            this.applySolverResidualAutoInstructionDefault();
            this.updateHasResidualAutoCode();
            this.updateHasIntendedIncompleteAutoCode();
            this.varCodingChanged.emit(this.varCoding);
          }
        });
      }
    }
  }

  addCode(codeType: CodeType) {
    if (this.varCoding && this.varCoding.codes) {
      const addResult = this.schemerService.addCode(
        this.varCoding.codes,
        codeType,
        this.varInfo?.multiple || false
      );
      if (typeof addResult === 'string') {
        this.messageDialog.open(MessageDialogComponent, {
          width: '400px',
          data: <MessageDialogData>{
            title: this.translateService.instant('code.prompt.add'),
            content: this.translateService.instant(addResult),
            type: MessageType.error
          }
        });
      } else {
        this.applySolverResidualAutoInstructionDefault();
        this.updateHasResidualAutoCode();
        this.updateHasIntendedIncompleteAutoCode();
        this.varCodingChanged.emit(this.varCoding);
      }
    }
  }

  canPasteSingleCode(): boolean {
    if (!this.varCoding || !this.varCoding.codes) {
      return false;
    }
    return this.schemerService.canPasteSingleCodeInto(this.varCoding.codes);
  }

  pasteSingleCode() {
    if (!this.varCoding || !this.varCoding.codes) {
      return;
    }
    const warningKeys = this.schemerService.getPasteSingleCodeWarningKeys(
      this.varCoding,
      this.varInfo
    );
    if (warningKeys.length > 0) {
      const warningContent = [
        this.translateService.instant('code.paste-warning.content'),
        ...warningKeys.map(key => this.translateService.instant(key))
      ].join(' ');
      const dialogRef = this.confirmDialog.open(ConfirmDialogComponent, {
        width: '500px',
        data: <ConfirmDialogData>{
          title: this.translateService.instant('code.paste-warning.title'),
          content: warningContent,
          confirmButtonLabel: this.translateService.instant('code.paste-warning.confirm'),
          showCancel: true
        }
      });
      this.dialogContext.afterClosed(dialogRef).subscribe(result => {
        this.changeDetector.markForCheck();
        if (result === true) this.performPasteSingleCode();
      });
      return;
    }
    this.performPasteSingleCode();
  }

  private performPasteSingleCode() {
    if (!this.varCoding || !this.varCoding.codes) {
      return;
    }
    const problemsBeforePaste = this.schemerService.getCodingProblemsForVarCoding(
      this.varCoding
    );
    const pasteResult = this.schemerService.pasteSingleCode(
      this.varCoding.codes
    );
    if (typeof pasteResult === 'string') {
      this.messageDialog.open(MessageDialogComponent, {
        width: '400px',
        data: <MessageDialogData>{
          title: this.translateService.instant('code.prompt.add'),
          content: this.translateService.instant(pasteResult),
          type: MessageType.error
        }
      });
    } else {
      this.applySolverResidualAutoInstructionDefault();
      this.updateHasResidualAutoCode();
      this.updateHasIntendedIncompleteAutoCode();
      this.varCodingChanged.emit(this.varCoding);
      const newProblems = VarCodingComponent.getNewCodingProblems(
        problemsBeforePaste,
        this.schemerService.getCodingProblemsForVarCoding(this.varCoding)
      );
      if (newProblems.length > 0) this.showPasteValidationWarning(newProblems);
    }
  }

  private static getNewCodingProblems(
    beforeProblems: CodingSchemeProblem[],
    afterProblems: CodingSchemeProblem[]
  ): CodingSchemeProblem[] {
    const beforeProblemKeys = new Set(beforeProblems.map(problem => (
      VarCodingComponent.getCodingProblemKey(problem)
    )));
    return afterProblems.filter(problem => (
      !beforeProblemKeys.has(VarCodingComponent.getCodingProblemKey(problem))
    ));
  }

  private static getCodingProblemKey(problem: CodingSchemeProblem): string {
    return [
      problem.variableId,
      problem.type,
      problem.breaking ? 'breaking' : 'warning',
      problem.code || ''
    ].join('|');
  }

  private showPasteValidationWarning(problems: CodingSchemeProblem[]): void {
    const problemDescriptions = Array.from(
      new Set(problems.map(problem => this.translateService.instant(
        `coding-problem.${problem.type}`
      )))
    );
    this.messageDialog.open(MessageDialogComponent, {
      width: '500px',
      data: <MessageDialogData>{
        title: this.translateService.instant('code.post-paste-validation.title'),
        content: [
          this.translateService.instant('code.post-paste-validation.content'),
          ...problemDescriptions
        ].join(' '),
        type: problems.some(problem => problem.breaking) ?
          MessageType.error :
          MessageType.warning
      }
    });
  }

  processingLabelKey(processingId: SourceProcessingType): string {
    return sourceProcessingLabelKey(processingId, this.varCoding?.sourceType);
  }

  editSourceParameters() {
    if (this.schemerService.userRole !== 'RO' && this.varCoding) {
      const dialogRef = this.editSourceParametersDialog.open(
        EditSourceParametersDialog,
        {
          width: '600px',
          minHeight: '400px',
          data: <EditSourceParametersDialogData>{
            selfId: this.varCoding.id,
            selfAlias: this.varCoding.alias || this.varCoding.id,
            sourceType: this.varCoding.sourceType,
            sourceParameters: this.varCoding.sourceParameters,
            deriveSources: this.sources
          }
        }
      );
      this.dialogContext.afterClosed(dialogRef).subscribe(dialogResult => {
        this.changeDetector.markForCheck();
        if (
          dialogResult && typeof dialogResult === 'object' &&
          this.varCoding
        ) {
          const {
            selfAlias, sourceType, sourceParameters, deriveSources
          } =
            dialogResult as EditSourceParametersDialogData;

          const prospectiveCoding: VariableCodingData = {
            ...this.varCoding,
            alias: selfAlias,
            sourceType,
            sourceParameters,
            deriveSources
          };
          const hasCodingScheme = !!this.schemerService.codingScheme;
          const variableCodings =
            this.schemerService.codingScheme?.variableCodings ||
            [this.varCoding];
          const identifierAnalysis = validateVariableCodingChange(
            hasCodingScheme ? this.schemerService.varList : [],
            variableCodings,
            {
              coding: prospectiveCoding,
              replacedCodingId: this.varCoding.id
            }
          );
          if (identifierAnalysis.hasProblems) {
            this.messageDialog.open(MessageDialogComponent, {
              width: '400px',
              data: <MessageDialogData>{
                title: this.translateService.instant('schemer.rename.error.title'),
                content: this.translateService.instant('data-error.variable-id.double'),
                type: MessageType.error
              }
            });
            return;
          }

          this.applySourceParameters(prospectiveCoding);
        }
      });
    }
  }

  private applySourceParameters(prospectiveCoding: VariableCodingData): void {
    const current = this.varCoding;
    if (!current) return;
    const save = () => {
      const {
        alias, sourceType, sourceParameters, deriveSources
      } = prospectiveCoding;
      Object.assign(current, {
        alias, sourceType, sourceParameters, deriveSources
      });
      this.applySolverResidualAutoInstructionDefault();
      this.updateVarInfo();
      this.varCodingChanged.emit(current);
    };
    const arrayRuleSets = this.varInfo?.multiple ?
      (current.codes || []).flatMap(code => code.ruleSets || [])
        .filter(set => set.valueArrayPos !== undefined) : [];
    if (!arrayRuleSets.length || this.schemerService.getVarInfoByCoding(prospectiveCoding)?.multiple !== false) {
      save();
      return;
    }

    const confirmation = this.confirmDialog.open(ConfirmDialogComponent, {
      width: '500px',
      autoFocus: false,
      data: <ConfirmDialogData>{
        title: this.translateService.instant('derive-processing.remove-array-references.title'),
        content: this.translateService.instant('derive-processing.remove-array-references.content'),
        confirmButtonLabel: this.translateService.instant('derive-processing.remove-array-references.confirm'),
        showCancel: true
      }
    });
    this.dialogContext.afterClosed(confirmation).subscribe(confirmed => {
      this.changeDetector.markForCheck();
      if (confirmed !== true) return;
      arrayRuleSets.forEach(set => { delete set.valueArrayPos; });
      save();
    });
  }

  ngOnDestroy(): void {
    this.dialogContext.destroy();
    if (this.lastChangeFromSubscription !== null) this.lastChangeFromSubscription.unsubscribe();
  }
}
