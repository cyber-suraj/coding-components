// eslint-disable-next-line import/extensions -- NodeNext needs the extension in emitted declarations.
import type { VariableInfo } from '@iqbspecs/variable-info/variable-info.interface.js';
import type { VariableInfoInput } from '@iqb/responses/variable-info';

/**
 * Item metadata for codebook
 */
export interface ItemMetadata {
  id: string;
  variableId: string;
}

/**
 * Settings for codebook content generation
 */
export type CodebookTrainingRequirementFilter = 'all' | 'required' | 'not-required';

export interface CodeBookContentSetting {
  /** Export format (docx or json) */
  exportFormat: 'json' | 'docx';
  /** Missings profile name */
  missingsProfile: string;
  /** Include only manual coding */
  hasOnlyManualCoding: boolean;
  /** Include general instructions */
  hasGeneralInstructions: boolean;
  /** Include derived variables */
  hasDerivedVars: boolean;
  /** Include only variables with codes */
  hasOnlyVarsWithCodes: boolean;
  /** Include closed variables */
  hasClosedVars: boolean;
  /** Convert code labels to uppercase */
  codeLabelToUpper: boolean;
  /** Show score */
  showScore: boolean;
  /** Hide item-variable relation */
  hideItemVarRelation: boolean;
  /** Filter variables by increased coder training requirement; omission means all. */
  trainingRequirement?: CodebookTrainingRequirementFilter;
}

/**
 * Missing code definition
 */
export interface Missing {
  /** Missing code */
  code: string | number;
  /** Missing label */
  label: string;
  /** Missing description */
  description: string;
}

/**
 * Code information for codebook
 */
export interface CodeInfo {
  /** Code ID */
  id: string;
  /** Code label */
  label: string;
  /** Code description */
  description: string;
  /** Code score (optional) */
  score?: string;
}

/**
 * Variable information for codebook
 */
export interface BookVariable {
  /** Variable ID */
  id: string;
  /** Variable label */
  label: string;
  /** Variable source type */
  sourceType: string;
  /** General instruction */
  generalInstruction: string;
  /** Codes */
  codes: CodeInfo[];
}

/**
 * Unit data for codebook
 */
export interface CodebookUnitDto {
  /** Unit key */
  key: string;
  /** Unit name */
  name: string;
  /** Variables */
  variables: BookVariable[];
  /** Missings */
  missings: Missing[];
  /** Items (optional) */
  items?: ItemMetadata[];
}

/**
 * Unit properties for codebook generation
 */
export interface UnitPropertiesForCodebook<TVariable extends VariableInfoInput = VariableInfo> {
  /** Unit ID */
  id: number;
  /** Unit key */
  key: string;
  /** Unit name */
  name: string;
  /** Coding scheme */
  scheme?: string;
  /** Scheme type */
  schemeType?: string;
  /** Metadata */
  metadata?: {
    /** Items */
    items?: ItemMetadata[];
  };
  /** Variables */
  variables?: TVariable[];
}

/**
 * Unit selection item for codebook export UI
 */
export interface UnitSelectionItem {
  /** Unit ID */
  unitId: number;
  /** Unit name */
  unitName: string;
  /** Unit alias */
  unitAlias?: string | null;
  key: string;
  groupName?: string;
  disabled?: boolean;
}

/**
 * Missings profile for selection
 */
export interface MissingsProfile {
  /** Profile ID */
  id: number;
  /** Profile label */
  label: string;
  /** Missings data */
  missings?: Missing[] | string;
}

/**
 * Codebook export configuration
 */
export interface CodebookExportConfig {
  /** Selected unit IDs */
  selectedUnits: number[];
  /** Content options */
  contentOptions: CodeBookContentSetting;
  /** Selected missings profile ID */
  missingsProfileId: number;
}
