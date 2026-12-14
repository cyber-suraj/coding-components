import { Component, Inject } from '@angular/core';
import {
  CdkDragDrop,
  moveItemInArray,
  transferArrayItem,
  CdkDropList,
  CdkDrag
} from '@angular/cdk/drag-drop';
import {
  MAT_DIALOG_DATA,
  MatDialogRef,
  MatDialogTitle,
  MatDialogContent,
  MatDialogActions,
  MatDialogClose
} from '@angular/material/dialog';
import { CodingFactory } from '@iqb/responses/coding-factory';
import { TranslateService, TranslateModule } from '@ngx-translate/core';
import { MatButton } from '@angular/material/button';
import { MatRadioGroup, MatRadioButton } from '@angular/material/radio';
import { CdkTextareaAutosize } from '@angular/cdk/text-field';
import { MatInput } from '@angular/material/input';
import { MatOption } from '@angular/material/core';
import { MatSelect } from '@angular/material/select';
import { MatIcon } from '@angular/material/icon';
import { MatChip, MatChipRemove } from '@angular/material/chips';
import { MatSelectionList, MatListOption } from '@angular/material/list';
import { ReactiveFormsModule, FormsModule } from '@angular/forms';
import { MatCheckbox } from '@angular/material/checkbox';
import { MatLabel, MatFormField } from '@angular/material/form-field';
import {
  CodeData,
  CodeType,
  CodeModelType,
  CodingRule,
  ProcessingParameterType,
  RuleSet,
  VariableCodingData
} from '@iqbspecs/coding-scheme/coding-scheme.interface';
import { normalizeVariableInfoType, ToTextFactory } from '@iqb/responses';
import type { VariableInfoInput } from '@iqb/responses/variable-info';
import { SchemerService } from '../../services/schemer.service';
import {
  createMathTableResultRule,
  isMathTableVariableInfo,
  MathTableGenerationMode,
  MATH_TABLE_GENERAL_MANUAL_INSTRUCTION,
  MATH_TABLE_MANUAL_CODE_INSTRUCTIONS,
  normaliseMathTableExpectedResult
} from './math-table-coding-generator';
import {
  createGeoGebraValueFragmenting,
  GeoGebraCodingMode,
  isGeoGebraVariableInfo
} from './geogebra-variable-coding-generator';

export interface GeneratedCodingData {
  id: string;
  alias: string;
  processing: ProcessingParameterType[];
  fragmenting: string;
  manualInstruction?: string;
  codeModel: CodeModelType;
  codes: CodeData[];
}

interface OptionData {
  value: string;
  oldIndex: number;
  label?: string;
}

interface NumericCodingDefinition {
  rules: CodingRule[];
  errorKeys: string[];
}

@Component({
  templateUrl: 'generate-coding-dialog.component.html',
  styles: [
    `
      .chip-list-column {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .coding-action {
        background: #cccccc;
        color: black;
        padding: 4px 10px;
      }
      .dragOptionBox {
        border: darkgray 1px solid;
      }
    `
  ],
  standalone: true,
  imports: [
    MatDialogTitle,
    MatDialogContent,
    MatLabel,
    MatCheckbox,
    ReactiveFormsModule,
    FormsModule,
    MatSelectionList,
    MatListOption,
    CdkDropList,
    MatChip,
    CdkDrag,
    MatIcon,
    MatChipRemove,
    MatFormField,
    MatSelect,
    MatOption,
    MatInput,
    CdkTextareaAutosize,
    MatRadioGroup,
    MatRadioButton,
    MatDialogActions,
    MatButton,
    MatDialogClose,
    TranslateModule
  ]
})
export class GenerateCodingDialogComponent {
  generationModel:
  | 'none'
  | 'single-choice-some'
  | 'single-choice-many'
  | 'multi-choice'
  | 'integer'
  | 'simple-input'
  | 'boolean-multi'
  | 'geogebra-boolean'
  | 'math-table';

  variableInfoText: string[] = [];
  selectedOption: string = '';
  selectedOptions: string[] = [];
  positionLabels: readonly string[] = [];
  selectedArrayPos: NonNullable<RuleSet['valueArrayPos']> = 'ANY_OPEN';
  booleanMultiSelections: boolean[] = [];
  multiChoiceOrderMatters = false;
  singleChoiceLongVersion = false;
  _options: OptionData[] = [];
  options: OptionData[] = [];
  selectedDragOptions: OptionData[] = [];
  textAsNumeric = false;
  numericMoreThen = '';
  numericLessThen = '';
  numericMax = '';
  numericMin = '';
  numericMatch = '';
  numericRuleText = '';
  numericRuleError = false;
  elseMethod: 'none' | 'auto' | 'instruction' = 'none';
  mathTableMode: MathTableGenerationMode = 'result-auto';
  mathTableExpectedResult = '';
  isGeoGebraVariable = false;
  geogebraExtractValue = false;
  geogebraCodingMode: GeoGebraCodingMode = 'numeric';
  geogebraPointX = '';
  geogebraPointXMoreThen = '';
  geogebraPointXMin = '';
  geogebraPointXLessThen = '';
  geogebraPointXMax = '';
  geogebraPointY = '';
  geogebraPointYMoreThen = '';
  geogebraPointYMin = '';
  geogebraPointYLessThen = '';
  geogebraPointYMax = '';
  geogebraBooleanValue: 'true' | 'false' = 'true';

  constructor(
    @Inject(MAT_DIALOG_DATA) public varInfo: VariableInfoInput,
    public translateService: TranslateService,
    public schemerService: SchemerService,
    public dialogRef: MatDialogRef<GenerateCodingDialogComponent>
  ) {
    this.generationModel = 'none';
    if (!varInfo) {
      return;
    }

    this.variableInfoText = ToTextFactory.varInfoAsText({ ...varInfo, values: varInfo.values || [] });
    const variableType = normalizeVariableInfoType(varInfo.type);

    if (isMathTableVariableInfo(varInfo)) {
      this.generationModel = 'math-table';
      this.elseMethod = 'auto';
      return;
    }

    this.isGeoGebraVariable = isGeoGebraVariableInfo(varInfo);
    this.geogebraExtractValue = this.isGeoGebraVariable;

    if (varInfo.values?.length) {
      this.elseMethod = varInfo.valuesComplete ? 'auto' : 'instruction';

      if (varInfo.multiple) {
        this.generationModel = 'multi-choice';
        this.positionLabels = varInfo.valuePositionLabels || [];
      } else {
        this.generationModel =
          varInfo.values.length > 20 ?
            'single-choice-many' :
            'single-choice-some';
      }

      this._options = varInfo.values.map((v, i) => ({
        value: typeof v.value === 'string' ? v.value : v.value.toString(),
        oldIndex: i,
        label: v.label ?? ''
      }));
      this.resetOptions();
      return;
    }

    if (varInfo.multiple && variableType === 'BOOLEAN') {
      this.elseMethod = 'auto';
      this.generationModel = 'boolean-multi';
      this.positionLabels = varInfo.valuePositionLabels || [];
      this.booleanMultiSelections = (this.positionLabels || []).map(
        () => false
      );
      return;
    }

    if (varInfo.multiple && variableType === 'STRING') {
      this.elseMethod = 'instruction';
      this.generationModel = 'simple-input';
      this.positionLabels = varInfo.valuePositionLabels || [];
      this.selectedArrayPos = this.positionLabels.length > 0 ? 0 : 'ANY_OPEN';
      return;
    }

    if (!varInfo.multiple) {
      this.elseMethod = 'auto';
      switch (variableType) {
        case 'INTEGER':
          this.generationModel = 'integer';
          break;
        case 'NUMBER':
          if (this.isGeoGebraVariable) {
            this.generationModel = 'integer';
          }
          break;
        case 'STRING':
          if (this.isGeoGebraVariable) {
            this.textAsNumeric = true;
          }
          this.generationModel = 'simple-input';
          break;
        case 'BOOLEAN':
          if (this.isGeoGebraVariable) {
            this.generationModel = 'geogebra-boolean';
          }
          break;
        default:
          break;
      }
    }

    this.updateNumericRuleText();
  }

  setGeoGebraCodingMode(mode: GeoGebraCodingMode): void {
    this.geogebraCodingMode = mode;
    this.textAsNumeric = ['numeric', 'angle', 'point'].includes(mode);
    if (mode === 'point') {
      this.geogebraExtractValue = true;
    }
    if (this.textAsNumeric) {
      this.updateNumericRuleText();
    }
  }

  isGeoGebraBooleanMode(): boolean {
    return this.generationModel === 'geogebra-boolean' ||
      (this.isGeoGebraVariable &&
        this.generationModel === 'simple-input' &&
        this.geogebraCodingMode === 'boolean');
  }

  isGeoGebraPointMode(): boolean {
    return this.isGeoGebraVariable &&
      this.generationModel === 'simple-input' &&
      this.geogebraCodingMode === 'point';
  }

  isNumericCodingMode(): boolean {
    return this.generationModel === 'integer' ||
      (this.generationModel === 'simple-input' &&
        this.textAsNumeric &&
        !this.isGeoGebraBooleanMode() &&
        !this.isGeoGebraPointMode());
  }

  isTextInputCodingMode(): boolean {
    return this.generationModel === 'simple-input' &&
      !this.textAsNumeric &&
      !this.isGeoGebraBooleanMode();
  }

  resetOptions(): void {
    const maxLength = 30;

    const truncate = (text: string | undefined): string | undefined => {
      if (!text) return text;
      return text.length > maxLength ?
        `${text.slice(0, maxLength - 1)}…` :
        text;
    };

    this.options = this._options.map(
      o => ({
        value: truncate(o.value),
        oldIndex: o.oldIndex,
        label: truncate(o.label)
      } as OptionData)
    );

    this.selectedOptions = [];
    this.selectedDragOptions = [];
  }

  updateNumericRuleText() {
    const { rules, errorKeys } = this.getNumericCodingDefinition();
    this.numericRuleError = errorKeys.length > 0;
    this.numericRuleText = this.numericRuleError ?
      errorKeys.map(key => this.translateService.instant(key)).join(' ') :
      rules.map(rule => {
        const label = this.translateService.instant(`rule.${rule.method}`);
        const separator = rule.method === 'NUMERIC_MATCH' ? ': ' : ' ';
        return `${label}${separator}${rule.parameters?.join(' / ')}`;
      }).join('; ');
  }

  private getNumericCodingDefinition(): NumericCodingDefinition {
    const parseValue = (value: string): number | null => {
      // The response converter returns 0 for an empty string, so check presence first.
      if (value.trim() === '') return null;
      const numericValue = CodingFactory.getValueAsNumber(value);
      return numericValue !== null && Number.isFinite(numericValue) ? numericValue : null;
    };
    const invalid = (errorKeys: string[]): NumericCodingDefinition => ({ rules: [], errorKeys });

    if (this.numericMatch.trim() !== '') {
      const matchValue = parseValue(this.numericMatch);
      return matchValue === null ?
        invalid(['coding.generate.invalid-number']) :
        { rules: [{ method: 'NUMERIC_MATCH', parameters: [matchValue.toString(10)] }], errorKeys: [] };
    }

    const inputs: Array<[CodingRule['method'], string]> = [
      ['NUMERIC_MORE_THAN', this.numericMoreThen],
      ['NUMERIC_MIN', this.numericMin],
      ['NUMERIC_LESS_THAN', this.numericLessThen],
      ['NUMERIC_MAX', this.numericMax]
    ];
    const values = inputs.map(([, value]) => parseValue(value));
    if (inputs.some(([, value], index) => value.trim() !== '' && values[index] === null)) {
      return invalid(['coding.generate.invalid-number']);
    }

    const [moreThan, min, lessThan, max] = values;
    const errorKeys: string[] = [];
    if (moreThan !== null && min !== null) errorKeys.push('coding.generate.only-one-lower-limit');
    if (lessThan !== null && max !== null) errorKeys.push('coding.generate.only-one-upper-limit');
    if (errorKeys.length > 0) return invalid(errorKeys);
    if (values.every(value => value === null)) return invalid(['coding.generate.empty-value']);

    const lower = moreThan ?? min;
    const upper = lessThan ?? max;
    if (lower !== null && upper !== null &&
      (lower > upper || (lower === upper && (moreThan !== null || lessThan !== null)))) {
      return invalid(['coding.generate.invalid-range']);
    }

    if (min !== null && max !== null) {
      return {
        rules: [{ method: 'NUMERIC_FULL_RANGE', parameters: [min.toString(10), max.toString(10)] }],
        errorKeys: []
      };
    }

    const rules: CodingRule[] = [];
    inputs.forEach(([method], index) => {
      const value = values[index];
      if (value !== null) rules.push({ method, parameters: [value.toString(10)] });
    });
    return { rules, errorKeys: [] };
  }

  // eslint-disable-next-line class-methods-use-this
  drop(event: CdkDragDrop<OptionData[]>): void {
    GenerateCodingDialogComponent.drop(event);
  }

  static drop(event: CdkDragDrop<OptionData[]>): void {
    if (!event) {
      return;
    }

    const {
      previousContainer, container, previousIndex, currentIndex
    } = event;

    if (previousContainer === container) {
      moveItemInArray(container.data, previousIndex, currentIndex);
    } else {
      transferArrayItem(
        previousContainer.data,
        container.data,
        previousIndex,
        currentIndex
      );
    }
  }

  returnOption(optionToReturn: OptionData): void {
    const removeIndex = this.selectedDragOptions.findIndex(
      o => o.value === optionToReturn.value
    );
    if (removeIndex === -1) {
      return;
    }
    this.selectedDragOptions.splice(removeIndex, 1);
    const insertIndex = this.options.findIndex(
      o => o.oldIndex > optionToReturn.oldIndex
    );

    if (insertIndex === -1) {
      this.options.push(optionToReturn);
    } else {
      this.options.splice(insertIndex, 0, optionToReturn);
    }
  }

  requiresMathTableExpectedResult(): boolean {
    return this.generationModel === 'math-table' &&
      this.mathTableMode === 'result-auto';
  }

  canGenerate(): boolean {
    if (this.generationModel === 'none') {
      return false;
    }

    if (this.requiresMathTableExpectedResult()) {
      return normaliseMathTableExpectedResult(this.mathTableExpectedResult).length > 0;
    }

    if (this.isGeoGebraPointMode()) {
      return this.createGeoGebraPointRules() !== null;
    }

    if (this.isNumericCodingMode()) {
      return this.getNumericCodingDefinition().errorKeys.length === 0;
    }

    return true;
  }

  private getSelectedArrayPos(): NonNullable<RuleSet['valueArrayPos']> {
    return typeof this.selectedArrayPos === 'number' && this.selectedArrayPos < 0 ?
      'ANY_OPEN' :
      this.selectedArrayPos;
  }

  private addCodeToVariable(
    newVardata: VariableCodingData,
    codeType: CodeType
  ): CodeData | null {
    const newCode = this.schemerService.addCode(
      newVardata.codes || [],
      codeType
    );

    return typeof newCode === 'string' ? null : newCode;
  }

  private addMathTableResultAutoCode(newVardata: VariableCodingData): boolean {
    const newCode = this.addCodeToVariable(newVardata, 'FULL_CREDIT');
    if (!newCode) return false;

    newCode.ruleSetOperatorAnd = true;
    newCode.ruleSets = [
      <RuleSet>{
        ruleOperatorAnd: false,
        rules: [
          createMathTableResultRule(this.mathTableExpectedResult)
        ]
      }
    ];
    return true;
  }

  private addMathTableResidualCode(newVardata: VariableCodingData): boolean {
    if (!['auto', 'instruction'].includes(this.elseMethod)) return true;

    const newResidualCode = this.addCodeToVariable(
      newVardata,
      this.elseMethod === 'instruction' ? 'RESIDUAL' : 'RESIDUAL_AUTO'
    );

    return !!newResidualCode;
  }

  private addMathTableManualCodes(newVardata: VariableCodingData): boolean {
    return ([
      'FULL_CREDIT',
      'PARTIAL_CREDIT',
      'NO_CREDIT',
      'TO_CHECK'
    ] as CodeType[]).every(codeType => {
      const newCode = this.addCodeToVariable(newVardata, codeType);
      if (!newCode) return false;

      newCode.ruleSetOperatorAnd = true;
      newCode.ruleSets = [];
      newCode.manualInstruction =
        MATH_TABLE_MANUAL_CODE_INSTRUCTIONS[codeType] || '';

      return true;
    });
  }

  private static createGeoGebraCoordinateRules(
    fragment: number,
    match: string,
    moreThan: string,
    min: string,
    lessThan: string,
    max: string
  ): CodingRule[] | null {
    const hasValue = (value: string): boolean => value.trim() !== '';
    const createRule = (
      method: CodingRule['method'],
      value: string
    ): CodingRule | null => {
      const numericValue = CodingFactory.getValueAsNumber(value);
      return numericValue === null ?
        null :
        {
          method,
          parameters: [numericValue.toString(10)],
          fragment
        };
    };

    if (hasValue(match)) {
      const matchRule = createRule('NUMERIC_MATCH', match);
      return matchRule ? [matchRule] : null;
    }

    const hasMoreThan = hasValue(moreThan);
    const hasMin = hasValue(min);
    const hasLessThan = hasValue(lessThan);
    const hasMax = hasValue(max);

    if ((hasMoreThan && hasMin) || (hasLessThan && hasMax)) {
      return null;
    }

    let lowerValue: number | null = null;
    if (hasMoreThan) {
      lowerValue = CodingFactory.getValueAsNumber(moreThan);
    } else if (hasMin) {
      lowerValue = CodingFactory.getValueAsNumber(min);
    }

    let upperValue: number | null = null;
    if (hasLessThan) {
      upperValue = CodingFactory.getValueAsNumber(lessThan);
    } else if (hasMax) {
      upperValue = CodingFactory.getValueAsNumber(max);
    }

    if (
      ((hasMoreThan || hasMin) && lowerValue === null) ||
      ((hasLessThan || hasMax) && upperValue === null)
    ) {
      return null;
    }

    if (
      lowerValue !== null &&
      upperValue !== null &&
      (
        lowerValue > upperValue ||
        (lowerValue === upperValue && (hasMoreThan || hasLessThan))
      )
    ) {
      return null;
    }

    if (hasMin && hasMax && lowerValue !== null && upperValue !== null) {
      return [{
        method: 'NUMERIC_FULL_RANGE',
        parameters: [
          lowerValue.toString(10),
          upperValue.toString(10)
        ],
        fragment
      }];
    }

    const ruleInputs: Array<[CodingRule['method'], string, boolean]> = [
      ['NUMERIC_MORE_THAN', moreThan, hasMoreThan],
      ['NUMERIC_MIN', min, hasMin],
      ['NUMERIC_LESS_THAN', lessThan, hasLessThan],
      ['NUMERIC_MAX', max, hasMax]
    ];
    const rules = ruleInputs
      .filter(([, , isPresent]) => isPresent)
      .map(([method, value]) => createRule(method, value));

    if (rules.some(rule => rule === null)) {
      return null;
    }

    return rules.filter((rule): rule is CodingRule => rule !== null);
  }

  private createGeoGebraPointRules(): CodingRule[] | null {
    const xRules = GenerateCodingDialogComponent.createGeoGebraCoordinateRules(
      0,
      this.geogebraPointX,
      this.geogebraPointXMoreThen,
      this.geogebraPointXMin,
      this.geogebraPointXLessThen,
      this.geogebraPointXMax
    );
    const yRules = GenerateCodingDialogComponent.createGeoGebraCoordinateRules(
      1,
      this.geogebraPointY,
      this.geogebraPointYMoreThen,
      this.geogebraPointYMin,
      this.geogebraPointYLessThen,
      this.geogebraPointYMax
    );

    if (xRules === null || yRules === null) {
      return null;
    }

    const pointRules = [...xRules, ...yRules];
    return pointRules.length > 0 ? pointRules : null;
  }

  private generateMathTableCoding(newVardata: VariableCodingData): void {
    if (this.mathTableMode === 'manual') {
      newVardata.codeModel = 'MANUAL_ONLY';
      newVardata.manualInstruction = MATH_TABLE_GENERAL_MANUAL_INSTRUCTION;

      if (!this.addMathTableManualCodes(newVardata)) {
        this.dialogRef.close(null);
        return;
      }

      this.dialogRef.close(newVardata);
      return;
    }

    newVardata.codeModel = this.elseMethod === 'instruction' ?
      'MANUAL_AND_RULES' :
      'RULES_ONLY';
    newVardata.manualInstruction = '';

    if (
      !this.addMathTableResultAutoCode(newVardata) ||
      !this.addMathTableResidualCode(newVardata)
    ) {
      this.dialogRef.close(null);
      return;
    }

    this.dialogRef.close(newVardata);
  }

  generateButtonClick() {
    if (!this.canGenerate()) {
      this.dialogRef.close(null);
    } else {
      const newVardata: VariableCodingData = {
        id: this.varInfo.id,
        alias: this.varInfo.alias || this.varInfo.id,
        label: '',
        sourceType: 'BASE',
        sourceParameters: {
          solverExpression: '',
          processing: []
        },
        deriveSources: [],
        processing: [],
        fragmenting: '',
        manualInstruction: '',
        codeModel: 'MANUAL_AND_RULES',
        codes: []
      };
      if (this.isGeoGebraVariable && (this.geogebraExtractValue || this.isGeoGebraPointMode())) {
        newVardata.fragmenting = createGeoGebraValueFragmenting(
          this.generationModel === 'geogebra-boolean' ?
            'boolean' :
            this.geogebraCodingMode
        );
      }
      if (this.generationModel === 'math-table') {
        this.generateMathTableCoding(newVardata);
        return;
      }

      if (['auto', 'instruction'].includes(this.elseMethod)) {
        const newResidualCode = this.schemerService.addCode(
          newVardata.codes || [],
          this.elseMethod === 'instruction' ? 'RESIDUAL' : 'RESIDUAL_AUTO'
        );
        if (
          typeof newResidualCode !== 'string' &&
          this.singleChoiceLongVersion
        ) {
          // todo: seems to fail - why?
          newResidualCode.id = 'INVALID';
        }
      }
      if (this.isGeoGebraPointMode()) {
        const pointRules = this.createGeoGebraPointRules();
        const newCode = this.schemerService.addCode(
          newVardata.codes || [],
          'FULL_CREDIT'
        );
        if (typeof newCode !== 'string' && pointRules) {
          newCode.ruleSetOperatorAnd = true;
          newCode.ruleSets = [
            <RuleSet>{
              ruleOperatorAnd: true,
              rules: pointRules
            }
          ];
          this.dialogRef.close(newVardata);
        } else {
          this.dialogRef.close(null);
        }
      } else if (this.isGeoGebraBooleanMode()) {
        const newCode = this.schemerService.addCode(
          newVardata.codes || [],
          'FULL_CREDIT'
        );
        if (typeof newCode !== 'string') {
          newCode.ruleSetOperatorAnd = true;
          newCode.ruleSets = [
            <RuleSet>{
              ruleOperatorAnd: false,
              rules: [
                {
                  method: this.geogebraBooleanValue === 'true' ? 'IS_TRUE' : 'IS_FALSE',
                  parameters: []
                }
              ]
            }
          ];
          this.dialogRef.close(newVardata);
        } else {
          this.dialogRef.close(null);
        }
      } else if (this.isNumericCodingMode()) {
        const numericRules = this.getNumericCodingDefinition().rules;
        const newCode = this.schemerService.addCode(
          newVardata.codes || [],
          'FULL_CREDIT'
        );
        if (typeof newCode !== 'string') {
          newCode.ruleSetOperatorAnd = true;
          newCode.ruleSets = [
            <RuleSet>{
              ruleOperatorAnd: true,
              ...(this.varInfo.multiple ? { valueArrayPos: this.getSelectedArrayPos() } : {}),
              rules: numericRules
            }
          ];
          this.dialogRef.close(newVardata);
        } else {
          this.dialogRef.close(null);
        }
      } else if (this.generationModel === 'simple-input') {
        const newCode = this.schemerService.addCode(
          newVardata.codes || [],
          'FULL_CREDIT'
        );
        if (typeof newCode !== 'string') {
          newCode.ruleSetOperatorAnd = true;
          newCode.ruleSets = [
            <RuleSet>{
              ruleOperatorAnd: false,
              ...(this.varInfo.multiple ? { valueArrayPos: this.getSelectedArrayPos() } : {}),
              rules: [
                {
                  method: 'MATCH',
                  parameters: [this.selectedOption || '']
                }
              ]
            }
          ];
          this.dialogRef.close(newVardata);
        }
      } else if (
        this.generationModel === 'single-choice-some' &&
        this.singleChoiceLongVersion
      ) {
        // eslint-disable-next-line eqeqeq
        this.options
          .filter(
            o => this.selectedOptions[0] && o.value === this.selectedOptions[0]
          )
          .forEach(o => {
            const newCode = this.schemerService.addCode(
              newVardata.codes || [],
              'FULL_CREDIT'
            );
            if (typeof newCode !== 'string') {
              newCode.ruleSetOperatorAnd = true;
              newCode.ruleSets = [
                <RuleSet>{
                  ruleOperatorAnd: false,
                  rules: [
                    <CodingRule>{
                      method: 'MATCH',
                      parameters: [o.value || '']
                    }
                  ]
                }
              ];
            }
          });
        // eslint-disable-next-line eqeqeq
        this.options
          .filter(
            o => !(this.selectedOptions[0] && o.value === this.selectedOptions[0])
          )
          .forEach(o => {
            const newCode = this.schemerService.addCode(
              newVardata.codes || [],
              'NO_CREDIT'
            );
            if (typeof newCode !== 'string') {
              newCode.ruleSetOperatorAnd = true;
              newCode.ruleSets = [
                <RuleSet>{
                  ruleOperatorAnd: false,
                  rules: [
                    <CodingRule>{
                      method: 'MATCH',
                      parameters: [o.value || '']
                    }
                  ]
                }
              ];
            }
          });
        // newVardata.codeModel = 'RULES_ONLY';
        if (newVardata.codes) {
          this.schemerService.sortCodes(newVardata.codes, true);
        }
        this.dialogRef.close(newVardata);
      } else if (
        this.generationModel === 'multi-choice' &&
        this.multiChoiceOrderMatters
      ) {
        const fullCreditRuleSets: RuleSet[] = [];
        this.selectedDragOptions.forEach((o, i) => {
          fullCreditRuleSets.push({
            ruleOperatorAnd: false,
            valueArrayPos: i,
            rules: [
              {
                method: 'MATCH',
                parameters: [o.value || '']
              }
            ]
          });
        });
        const newCode = this.schemerService.addCode(
          newVardata.codes || [],
          'FULL_CREDIT'
        );
        if (typeof newCode !== 'string') {
          newCode.ruleSetOperatorAnd = true;
          newCode.ruleSets = fullCreditRuleSets;
          this.dialogRef.close(newVardata);
        } else {
          this.dialogRef.close(null);
        }
      } else if (this.generationModel === 'boolean-multi') {
        const fullCreditRuleSets: RuleSet[] = [];
        (this.booleanMultiSelections || []).forEach((isSelected, i) => {
          fullCreditRuleSets.push({
            ruleOperatorAnd: false,
            valueArrayPos: i,
            rules: [
              {
                method: isSelected ? 'IS_TRUE' : 'IS_FALSE',
                parameters: []
              }
            ]
          });
        });

        const newCode = this.schemerService.addCode(
          newVardata.codes || [],
          'FULL_CREDIT'
        );
        if (typeof newCode !== 'string') {
          newCode.ruleSetOperatorAnd = true;
          newCode.ruleSets = fullCreditRuleSets;
          this.dialogRef.close(newVardata);
        } else {
          this.dialogRef.close(null);
        }
      } else if (
        ['multi-choice', 'single-choice-many', 'single-choice-some'].includes(
          this.generationModel
        )
      ) {
        const fullCreditRules: CodingRule[] = [];
        if (this.generationModel === 'single-choice-many') {
          fullCreditRules.push({
            method: 'MATCH',
            parameters: [this.selectedOption || '']
          });
        } else if (this.selectedOptions.length > 0) {
          if (normalizeVariableInfoType(this.varInfo.type) === 'BOOLEAN') {
            this.selectedOptions.forEach(s => {
              fullCreditRules.push({
                method: s === 'true' ? 'IS_TRUE' : 'IS_FALSE',
                parameters: []
              });
            });
          } else {
            this.selectedOptions.forEach(s => {
              fullCreditRules.push({
                method: 'MATCH',
                parameters: [s]
              });
            });
          }
        } else if (normalizeVariableInfoType(this.varInfo.type) === 'BOOLEAN') {
          fullCreditRules.push({
            method: 'IS_TRUE',
            parameters: []
          });
        } else {
          fullCreditRules.push({
            method: 'MATCH',
            parameters: ['']
          });
        }
        const newCode = this.schemerService.addCode(
          newVardata.codes || [],
          'FULL_CREDIT'
        );
        if (typeof newCode !== 'string') {
          newCode.ruleSetOperatorAnd = true;
          newCode.ruleSets = [
            <RuleSet>{
              ruleOperatorAnd: false,
              rules: fullCreditRules
            }
          ];
          this.dialogRef.close(newVardata);
        } else {
          this.dialogRef.close(null);
        }
      } else {
        this.dialogRef.close(null);
      }
    }
  }
}
