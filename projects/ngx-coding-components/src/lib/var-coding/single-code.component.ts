import {
  Component, EventEmitter, Input, Output
} from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatInput } from '@angular/material/input';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatIconButton } from '@angular/material/button';
import { MatDivider } from '@angular/material/divider';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import {
  CodeData,
  CodeModelType,
  CodeType,
  VariableCodingData
} from '@iqbspecs/coding-scheme/coding-scheme.interface';
import type { VariableInfoInput } from '@iqb/responses/variable-info';
import { SchemerService } from '../services/schemer.service';
import { ensureResidualAutoManualInstruction } from '../services/schemer-code-ops';
import { CodeRulesComponent } from './code-rules/code-rules.component';
import { CodeInstructionComponent } from './code-instruction.component';

@Component({
  selector: 'single-code',
  templateUrl: 'single-code.component.html',
  styles: `
    .code {
      display: grid;
      grid-template-columns: 48px minmax(0, 1fr) 48px 48px;
      gap: 10px;
      margin-bottom: 10px;
    }
    .code.with-instruction {
      grid-template-columns: 48px minmax(0, 3fr) minmax(0, 2fr) 48px 48px;
    }
    .code-content, .side-instruction {
      min-width: 0;
    }
    .code-main-data {
      background-color: whitesmoke;
      flex-wrap: wrap;
    }
    .code-main-data > mat-form-field {
      flex-shrink: 0;
    }
    @container var-coding (max-width: 800px) {
      .code, .code.with-instruction {
        grid-template-columns: 48px minmax(0, 1fr) 48px 48px;
      }
      .code-type {
        grid-column: 1;
        grid-row: 1;
      }
      .copy-code {
        grid-column: 3;
        grid-row: 1;
      }
      .delete-code {
        grid-column: 4;
        grid-row: 1;
      }
      .code-content {
        grid-column: 1 / -1;
        grid-row: 2;
      }
      .side-instruction {
        grid-column: 1 / -1;
        grid-row: 3;
      }
    }
    .not-unique-id {
      border: orange solid 2px;
    }
    .correct {
      border: limegreen solid 2px;
    }
    .unique-id, .not-correct {
      border: transparent solid 2px;
    }
    .type-residual-auto {
      background: bisque;
      padding: 10px 4px;
    }
    .type-no-residual-auto {
      padding-left: 8px;
    }
    .type-intended-incomplete {
      background: bisque;
      padding: 15px 4px;
    }
  `,
  standalone: true,
  imports: [
    MatIconButton,
    MatTooltipModule,
    MatIcon,
    MatFormField,
    MatLabel,
    MatInput,
    ReactiveFormsModule,
    FormsModule,
    TranslateModule,
    CodeRulesComponent,
    CodeInstructionComponent,
    MatDivider,
    MatMenu,
    MatMenuItem,
    MatMenuTrigger
  ]
})
export class SingleCodeComponent {
  @Output() codeDataChanged = new EventEmitter<CodeData>();
  @Input() code: CodeData | undefined;
  @Input() allCodes: CodeData[] | undefined;
  @Input() varInfo: VariableInfoInput | undefined;
  @Input() fragmentMode: boolean | undefined;
  @Input() codeIndex: number | undefined;
  @Input() codeModel: CodeModelType | undefined;
  @Input() sourceType: VariableCodingData['sourceType'] | undefined;
  @Input() hasResidualAutoCode = false;
  @Input() hasIntendedIncompleteAutoCode = false;

  constructor(public schemerService: SchemerService) {}

  canCopySingleCode(): boolean {
    if (this.schemerService.userRole === 'RO') {
      return false;
    }
    return !!this.code;
  }

  copySingleCode() {
    if (!this.code) {
      return;
    }
    this.schemerService.copySingleCode(this.code);
  }

  codeIdIsUnique(
    codeToValidate: number | 'INTENDED_INCOMPLETE' | 'INVALID',
    codeIndex?: number
  ): boolean {
    if (
      !this.allCodes ||
      codeToValidate === 'INVALID' ||
      codeToValidate === 'INTENDED_INCOMPLETE'
    ) {
      return true;
    }
    const firstEqualCode = this.allCodes.find(
      (c: CodeData, index: number) => index !== codeIndex && c.id === codeToValidate
    );
    return !firstEqualCode;
  }

  deleteCode(codeIndex?: number) {
    if (this.allCodes && typeof codeIndex !== 'undefined') {
      this.schemerService.deleteCode(this.allCodes, codeIndex);
      this.setCodeChanged();
    }
  }

  setCodeChanged() {
    this.codeDataChanged.emit(this.code);
  }

  setCodeType(codeType: CodeType) {
    if (this.code) {
      this.code.type = codeType;
      ensureResidualAutoManualInstruction(this.code);
      this.setCodeChanged();
    }
  }

  showResidualAutoManualInstruction(): boolean {
    return this.sourceType === 'SOLVER';
  }

  showManualOnlyInstruction(): boolean {
    if (!this.code) return false;
    if (this.code.type === 'RESIDUAL_AUTO') return this.showResidualAutoManualInstruction();
    return this.code.type !== 'INTENDED_INCOMPLETE';
  }

  showSideInstruction(): boolean {
    if (!this.code) return false;
    if (this.code.type === 'RESIDUAL_AUTO') return this.showResidualAutoManualInstruction();
    if (this.code.type === 'INTENDED_INCOMPLETE') return !!this.code.manualInstruction;
    return true;
  }

  suppressResidualAutoWarning(): boolean {
    return this.showResidualAutoManualInstruction();
  }

  setCodeInvalid() {
    if (this.code) {
      this.code.id = 'INVALID';
      this.setCodeChanged();
    }
  }

  setCodeValid() {
    if (this.code && this.allCodes) {
      const hasNullCode =
        this.allCodes.length > 0 ?
          !!this.allCodes.find(c => c.id === 0) :
          false;
      if (hasNullCode) {
        let maxId = 0;
        if (this.allCodes.length > 0) {
          maxId = Math.max(
            ...this.allCodes
              .filter(c => typeof c.id === 'number')
              .map(c => Number(c.id) || 0)
          );
        }
        this.code.id = maxId + 1;
      } else {
        this.code.id = 0;
      }
      this.setCodeChanged();
    }
  }
}
