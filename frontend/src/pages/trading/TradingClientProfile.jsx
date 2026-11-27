import React, { useState, useEffect } from 'react';
import WriteOnly from '../../components/WriteOnly.jsx';
import { useParams, Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { isTradingClientRole, ROLE_GROUPS } from '../../roles.js';
import api from '../../api/client';
import { PageHeader, Card, Table, Badge, Modal } from '../../components/ui.jsx';
import { DocumentManager } from '../../components/DocumentManager.jsx';
import { fmtDate } from '../../datetime.js';
import { showAlert, askText } from '../../lib/dialogs.js';
import { CONTACT_RULES, contactProblems } from '../../lib/kycValidation.js';

const CONTACT_KEYS = ['contact_person', 'mobile', 'email', 'pin_code', 'address'];

export default function TradingClientProfile() {
  const { id: paramId } = useParams();
  const { user } = useAuth();
  
  const isClient = isTradingClientRole(user?.role);
  const id = isClient ? user?.entity_id : paramId;

  const [client, setClient] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showSuspendModal, setShowSuspendModal] = useState(false);
  // Contact details can be corrected after onboarding; PUT /trading-clients/:id
  // applies the same PIN, mobile and email rules as onboarding.
  const [contactDraft, setContactDraft] = useState(null);
  const [savingContact, setSavingContact] = useState(false);

  useEffect(() => {
    if (id) fetchProfile();
    else setLoading(false);
  }, [id]);

  const fetchProfile = () => {
    setLoading(true);
    api.tradingClients.get(id).then(res => {
      setClient(res);
      setLoading(false);
    }).catch(err => {
      showAlert("Could not load this client's profile. Reload the page, or open the client again from the Trading Clients list.");
      setLoading(false);
    });
  };

  const canWrite = ROLE_GROUPS.TRADING_WRITE.includes(user?.role);

  // Pre-payment moves only through this call, so each one carries who and why.
  const handlePrepayment = async () => {
    const amount = Number((await askText('Amount received in ₹ (use a minus sign to take money off):')));
    if (!amount) return;
    const reason = (await askText('Receipt / UTR reference or reason:'));
    if (!reason || !reason.trim()) return;
    api.tradingClients.adjustPrepayment(id, amount, reason.trim())
      .then(setClient)
      .catch((err) => showAlert(err.response?.data?.error || 'Could not update the pre-payment balance'));
  };

  const handleSuspend = () => {
    api.tradingClients.suspend(id, 'Risk limit breached or manual intervention').then(() => {
      setShowSuspendModal(false);
      fetchProfile();
    }).catch(err => {
      showAlert('Could not suspend the client. Try again in a minute; if it keeps failing, reload the page.');
    });
  };

  const openContactEdit = () => {
    setContactDraft(Object.fromEntries(CONTACT_KEYS.map((k) => [k, client?.[k] ?? ''])));
  };

  const saveContact = async (e) => {
    e.preventDefault();
    const problems = contactProblems(contactDraft);
    if (problems.length) {
      showAlert('Fix these before saving the contact details.', { tone: 'error', title: 'Contact details not saved', items: problems.map((m) => ({ label: m.split(' "')[0], message: m })) });
      return;
    }
    setSavingContact(true);
    try {
      const body = Object.fromEntries(CONTACT_KEYS.map((k) => [k, String(contactDraft[k] ?? '').trim() || null]));
      const updated = await api.tradingClients.update(id, body);
      setClient((c) => ({ ...c, ...updated }));
      setContactDraft(null);
    } catch (err) {
      showAlert(err.response?.data?.error || 'Could not save the contact details. Check them and try again.');
    } finally {
      setSavingContact(false);
    }
  };

  if (loading) return <div style={{ padding: 24 }}>Loading…</div>;
  if (!id) return <div style={{ padding: 24 }}>No client is selected. Open a client from the Trading Clients list.</div>;
  if (!client) return <div style={{ padding: 24 }}>This client could not be found. Go back to the Trading Clients list and open it again.</div>;

  return (
    <div style={{ padding: 24 }}>
      <PageHeader 
        title={`Profile: ${client.name}`} 
        actions={
          !isClient && (
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Link className="btn btn-outline" to="/trading/clients">Back to List</Link>
              <WriteOnly><button type="button" className="btn btn-outline" onClick={openContactEdit}>Edit Contact Details</button></WriteOnly>
              {client.status === 'ACTIVE' && (
                <WriteOnly><button type="button" className="btn btn-outline" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }} onClick={() => setShowSuspendModal(true)}>
                  Suspend Client
                </button></WriteOnly>
              )}
            </div>
          )
        }
      />

      <Card title="Master & Operational Details" style={{ marginBottom: 24 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(280px, 100%), 1fr))', gap: 15 }}>
          <div><strong>Client ID:</strong> {client.id}</div>
          <div><strong>Type:</strong> <Badge>{client.client_type}</Badge></div>
          <div><strong>Status:</strong> <Badge type={client.status === 'ACTIVE' ? 'success' : 'danger'}>{client.status}</Badge></div>
          <div><strong>Risk Rating:</strong> <Badge type={client.risk_rating === 'HIGH' ? 'danger' : client.risk_rating === 'LOW' ? 'success' : 'warning'}>{client.risk_rating}</Badge></div>
          <div><strong>Exposure Limit:</strong> ₹{Number(client.exposure_limit || 0).toLocaleString('en-IN')}</div>
          <div><strong>NOC Valid From:</strong> {client.noc_valid_from || <span style={{ color: 'var(--text-muted)' }}>Not recorded</span>}</div>
          <div><strong>NOC Valid Till:</strong> <span style={{ color: !client.noc_valid_till ? 'var(--text-muted)' : new Date(client.noc_valid_till) < new Date() ? 'var(--on-red)' : 'var(--on-green)' }}>{client.noc_valid_till || 'Not Uploaded'}</span></div>
          <div><strong>Virtual Account No.:</strong> {client.virtual_account_no || <span style={{ color: 'var(--slate-500)' }}>Not set — receipts cannot be matched automatically</span>}</div>
          <div><strong>Credit Limit:</strong> ₹{(client.credit_limit || 0).toLocaleString('en-IN')}</div>
          <div>
            <strong>Pre-payment Balance:</strong> ₹{Number(client.pre_payment_balance || 0).toLocaleString('en-IN')}
            {canWrite && !isClient && (
              <button type="button" className="btn btn-outline" style={{ marginLeft: 10, padding: '2px 10px', fontSize: 14 }} onClick={handlePrepayment}>
                Record receipt
              </button>
            )}
          </div>
          <div><strong>Margin Available:</strong> ₹{Number(client.margin_available || 0).toLocaleString('en-IN')}</div>
          {[
            ['Contact Person', client.contact_person],
            ['Mobile No.', client.mobile],
            ['Email', client.email],
            ['PIN Code', client.pin_code],
            ['Full Address', client.address],
          ].map(([label, value]) => (
            <div key={label}><strong>{label}:</strong> {value && String(value).trim() ? value : <span style={{ color: 'var(--text-muted)' }}>—</span>}</div>
          ))}
          {client.entity_details && (
            <>
              <div><strong>PAN No.:</strong> {client.entity_details.pan_no}</div>
              <div><strong>GST No.:</strong> {client.entity_details.gst_no}</div>
            </>
          )}
        </div>
      </Card>

      <Card title="Authorized Signatories" style={{ marginBottom: 24 }}>
        <Table 
          data={client.signatories || []}
          emptyMessage="No authorised signatories on file for this client yet."
          columns={[
            { key: 'name', label: 'Name' },
            { key: 'designation', label: 'Designation' },
            { key: 'contact_info', label: 'Contact' },
            { key: 'is_active', label: 'Status', render: r => <Badge type={r.is_active ? 'success' : 'neutral'}>{r.is_active ? 'Active' : 'Inactive'}</Badge> },
            { key: 'created_at', label: 'Added On', render: r => fmtDate(r.created_at) }
          ]}
        />
      </Card>

      <Card title="Exchange Memberships">
        <Table 
          data={client.exchanges || []}
          emptyMessage="No exchange memberships on file for this client yet."
          columns={[
            { key: 'exchange', label: 'Exchange', render: r => <Badge type="primary">{r.exchange}</Badge> },
            { key: 'registration_id', label: 'Registration ID' },
            { key: 'is_active', label: 'Status', render: r => <Badge type={r.is_active ? 'success' : 'neutral'}>{r.is_active ? 'Active' : 'Inactive'}</Badge> },
            { key: 'created_at', label: 'Added On', render: r => fmtDate(r.created_at) }
          ]}
        />
      </Card>

      <div style={{ marginBottom: 24 }}>
        <DocumentManager 
          moduleName="TRADING_CLIENTS"
          entityId={client.id} 
          title="Client Documents (KYC, NOC, Agreements)" 
        />
      </div>

      {contactDraft && (
        <Modal open={true} onClose={() => setContactDraft(null)} title="Edit Contact Details" width="form">
          <form onSubmit={saveContact}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(240px, 100%), 1fr))', gap: 14 }}>
              <label className="field"><span className="field-label">Contact Person</span>
                <input className="input" name="contact_person" autoComplete="off" maxLength={120} value={contactDraft.contact_person} onChange={(e) => setContactDraft({ ...contactDraft, contact_person: e.target.value })} />
              </label>
              <label className="field"><span className="field-label">Mobile No.</span>
                <input type="tel" className="input" name="mobile" autoComplete="off" inputMode="numeric" maxLength={10} placeholder={`e.g. ${CONTACT_RULES.mobile.example}…`}
                  pattern={CONTACT_RULES.mobile.html} title={CONTACT_RULES.mobile.rule}
                  value={contactDraft.mobile} onChange={(e) => setContactDraft({ ...contactDraft, mobile: e.target.value.replace(/\D+/g, '') })} />
              </label>
              <label className="field"><span className="field-label">Email</span>
                <input type="email" className="input" name="email" autoComplete="off" spellCheck={false} value={contactDraft.email} onChange={(e) => setContactDraft({ ...contactDraft, email: e.target.value })} />
              </label>
              <label className="field"><span className="field-label">PIN Code</span>
                <input className="input" name="pin_code" autoComplete="off" inputMode="numeric" maxLength={6} placeholder={`e.g. ${CONTACT_RULES.pin_code.example}…`}
                  pattern={CONTACT_RULES.pin_code.html} title={CONTACT_RULES.pin_code.rule}
                  value={contactDraft.pin_code} onChange={(e) => setContactDraft({ ...contactDraft, pin_code: e.target.value.replace(/\D+/g, '') })} />
              </label>
              <label className="field" style={{ gridColumn: '1 / -1' }}><span className="field-label">Full Address</span>
                <textarea className="input" name="address" autoComplete="off" rows={3} maxLength={500} value={contactDraft.address} onChange={(e) => setContactDraft({ ...contactDraft, address: e.target.value })} />
              </label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
              <button type="button" className="btn btn-outline" onClick={() => setContactDraft(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={savingContact}>{savingContact ? 'Saving…' : 'Save Contact Details'}</button>
            </div>
          </form>
        </Modal>
      )}

      {showSuspendModal && (
        <Modal open={true} onClose={() => setShowSuspendModal(false)} title="Suspend Trading Client" width="compact">
          <div style={{ marginBottom: 20, color: 'var(--on-red)' }}>
            <p><strong>Warning:</strong> Suspending this client blocks new bids from it at once. Suspend {client.name}?</p>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn btn-outline" onClick={() => setShowSuspendModal(false)}>Cancel</button>
            <WriteOnly><button type="button" className="btn btn-danger" onClick={handleSuspend}>Suspend Client</button></WriteOnly>
          </div>
        </Modal>
      )}
    </div>
  );
}
