import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../api/client.js';
import IsetReportTable from './IsetReportTable.jsx';

/**
 * Loads title/columns from /api/iset-reports/meta catalogs, then rows for `kind`.
 * Used for remaining Reports / CERC / CEA / ERP / MMR screens.
 */
export default function GenericIsetReport({ kind: kindProp }) {
  const params = useParams();
  const kind = kindProp || params.kind;
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setError('');
    setMeta(null);
    api.isetReports.meta()
      .then((m) => {
        const cat = m?.catalogs?.[kind];
        if (!cat) {
          setError(`There is no report called "${kind}". Pick the report again from the menu.`);
          return;
        }
        setMeta(cat);
      })
      .catch(() => setError('Could not load the report layout. Reload the page to try again.'));
  }, [kind]);

  if (error) {
    return <div role="alert" style={{ padding: 20, color: 'var(--red-deep)' }}>{error}</div>;
  }
  if (!meta) {
    return <div className="page-loading" style={{ padding: 20 }}>Loading…</div>;
  }

  return (
    <IsetReportTable
      kind={kind}
      title={meta.title}
      columns={meta.columns}
      showSr={meta.showSr !== false}
    />
  );
}
