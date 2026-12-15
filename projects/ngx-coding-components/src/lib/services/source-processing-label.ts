import { SourceProcessingType, SourceType } from '@iqbspecs/coding-scheme';

export const partialCreditOptions: SourceProcessingType[] = [
  'TAKE_DISPLAYED_AS_ZERO_IF_PARTIAL',
  'TAKE_EMPTY_AS_ZERO_IF_PARTIAL',
  'TAKE_NOT_REACHED_AS_ZERO_IF_PARTIAL'
];

export function sourceProcessingLabelKey(processingId: SourceProcessingType, sourceType?: SourceType): string {
  const concatPartial = sourceType === 'CONCAT_CODE' && partialCreditOptions.includes(processingId);
  return `derive-processing.${processingId}${concatPartial ? '_CONCAT_CODE' : ''}`;
}
