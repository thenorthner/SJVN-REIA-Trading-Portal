import React from 'react';
import CsvUploaderForm from './CsvUploaderForm.jsx';

export default function ChargesUploader() {
  return (
    <CsvUploaderForm
      kind="CHARGES"
      title="Charges File Upload"
      fields={['exchange', 'dates', 'charges_type']}
      registerLink="/uploader/charges-register"
    />
  );
}
