import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { SourceType } from '@iqbspecs/coding-scheme';
import translations from '../../../../translations/de.json';
import { SchemerService } from '../../services/schemer.service';
import { EditSourceParametersDialog, EditSourceParametersDialogData } from './edit-source-parameters-dialog.component';

describe('rendered partial-credit source parameters', () => {
  (['SUM_SCORE', 'SUM_CODE', 'CONCAT_CODE'] as SourceType[]).forEach(sourceType => {
    it(`renders, toggles and isolates partial-credit settings for ${sourceType}`, async () => {
      const original: EditSourceParametersDialogData = {
        selfId: 'derived',
        selfAlias: 'derived',
        sourceType,
        deriveSources: ['a'],
        sourceParameters: { processing: [] }
      };
      const service = new SchemerService();
      service.setCodingScheme({ variableCodings: [{ id: 'a', sourceType: 'BASE', codes: [] }] } as never);
      await TestBed.configureTestingModule({
        imports: [EditSourceParametersDialog, TranslateModule.forRoot()],
        providers: [
          provideNoopAnimations(),
          { provide: MAT_DIALOG_DATA, useValue: original },
          { provide: MatDialogRef, useValue: jasmine.createSpyObj('MatDialogRef', ['close']) },
          { provide: SchemerService, useValue: service }
        ]
      }).compileComponents();
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('de', translations);
      translate.use('de');
      const fixture = TestBed.createComponent(EditSourceParametersDialog);
      fixture.detectChanges();
      await fixture.whenStable();

      const element: HTMLElement = fixture.nativeElement;
      const checkboxes = Array.from(element.querySelectorAll('mat-checkbox'));
      expect(checkboxes.length).toBe(sourceType === 'CONCAT_CODE' ? 4 : 3);
      const label = sourceType === 'CONCAT_CODE' ?
        'Nicht erreichte Quellantworten bei begonnener Bearbeitung durch x ersetzen' :
        'Nicht erreichte Quellantworten bei begonnener Bearbeitung als 0 werten';
      const input = checkboxes.find(box => box.textContent?.includes(label))?.querySelector('input');
      expect(input).toBeDefined();
      expect(input!.checked).toBeFalse();
      expect(element.textContent).toContain('mindestens eine regulär kodierte Teilantwort');
      expect(element.textContent?.includes('absichtlich unvollständig')).toBe(sourceType === 'CONCAT_CODE');
      input!.click();
      fixture.detectChanges();
      expect(fixture.componentInstance.data.sourceParameters.processing)
        .toEqual(['TAKE_NOT_REACHED_AS_ZERO_IF_PARTIAL']);
      expect(original.sourceParameters.processing).toEqual([]);
      input!.click();
      fixture.detectChanges();
      expect(fixture.componentInstance.data.sourceParameters.processing).toEqual([]);
      fixture.componentInstance.data.sourceType = 'SOLVER';
      fixture.componentInstance.updatePossibleDeriveProcessing();
      fixture.changeDetectorRef.markForCheck();
      await fixture.whenStable();
      expect(element.querySelectorAll('mat-checkbox').length).toBe(0);
      fixture.destroy();
    });
  });
});
