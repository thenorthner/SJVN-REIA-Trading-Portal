import React, { useState, useEffect } from 'react';
import { api } from '../../api/client.js';
import ReactQuill from 'react-quill';
import 'react-quill/dist/quill.snow.css';
import { PageHeader, Card, Tabs, Tab } from '../../components/ui.jsx';
import { showAlert } from '../../lib/dialogs.js';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useUrlState } from '../../lib/useUrlState.js';

const MODULES = {
  toolbar: [
    [{ 'header': [1, 2, 3, false] }],
    ['bold', 'italic', 'underline', 'strike', 'blockquote'],
    [{'list': 'ordered'}, {'list': 'bullet'}, {'indent': '-1'}, {'indent': '+1'}],
    ['link', 'image'],
    ['clean']
  ],
};

const FORMATS = [
  'header',
  'bold', 'italic', 'underline', 'strike', 'blockquote',
  'list', 'bullet', 'indent',
  'link', 'image'
];

// Only the groups the broadcast route (backend/src/routes/communications.js,
// resolveRecipients) turns into recipients. Region groups were dropped: the
// route sent a "region" broadcast to every user and client, whatever the region.
const RECIPIENT_GROUPS = [
  {
    id: 'portfolio',
    label: 'By Portfolio',
    children: [
      { id: 'client_sjvn', label: 'SJVN Limited (Internal Users)' },
      { id: 'client_ntpc', label: 'Sellers / Generators (Approved)' },
      { id: 'client_discom', label: 'Buyers / State DISCOMs (Approved)' }
    ]
  },
  {
    id: 'role',
    label: 'By Operational Role',
    children: [
      { id: 'role_trader', label: 'Trading Desk / Bidding Officers' },
      { id: 'role_plant', label: 'Plant Operators (Scheduling)' },
      { id: 'role_billing', label: 'Billing & Commercial' }
    ]
  }
];

const TEMPLATES = [
  {
    id: 'format_d',
    label: 'Format-D Dispatch Notice',
    subject: 'Format-D Dispatch Instructions for {{delivery_date}}',
    body: '<p>Dear {{client_name}},</p><p>Please find attached the Format-D dispatch instructions for Delivery Date: <strong>{{delivery_date}}</strong>.</p><p>Ensure schedules are updated accordingly.</p><p>Regards,<br/>SJVN Trading Desk</p>'
  },
  {
    id: 'gate_closure',
    label: 'Gate Closure Reminder',
    subject: 'URGENT: Gate Closure Warning for RTM',
    body: '<p><strong>URGENT NOTIFICATION</strong></p><p>This is a reminder that the gate closure for the upcoming RTM session is approaching in 15 minutes.</p><p>Please finalize all bids for {{contract_id}} immediately.</p>'
  },
  {
    id: 'monthly_settlement',
    label: 'Monthly Settlement Summary',
    subject: 'Monthly Settlement Summary - {{month_year}}',
    body: '<p>Dear {{client_name}},</p><p>The provisional settlement statement for the month of {{month_year}} has been generated.</p><p>Please review the attached summaries and raise any disputes within 7 days.</p>'
  }
];

function TreeCheckbox({ node, selected, toggle }) {
  // A category box stands for its groups: ticked when every group under it is.
  const isChecked = node.children
    ? node.children.every((c) => selected.includes(c.id))
    : selected.includes(node.id);
  const [expanded, setExpanded] = useState(true);

  return (
    <div style={{ marginLeft: 20, marginTop: 5 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {node.children && (
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, width: 16, color: 'inherit', display: 'inline-flex' }}
          >
            {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
            <span className="sr-only">{expanded ? `Collapse ${node.label}` : `Expand ${node.label}`}</span>
          </button>
        )}
        {!node.children && <span style={{ width: 16 }} aria-hidden="true"></span>}
        <input
          type="checkbox"
          aria-label={`Send to ${node.label}`}
          checked={isChecked}
          onChange={() => toggle(node.id)}
        />
        <span>{node.label}</span>
      </div>
      {expanded && node.children && (
        <div style={{ borderLeft: '1px dashed var(--border)', marginLeft: 8 }}>
          {node.children.map(child => (
            <TreeCheckbox key={child.id} node={child} selected={selected} toggle={toggle} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function BulkCommunications() {
  const [activeTab, setActiveTab] = useUrlState('tab', 'compose');
  const [subject, setSubject] = useState('');
  const [bodyHtml, setBodyHtml] = useState('');
  const [selectedGroups, setSelectedGroups] = useState([]);
  const [files, setFiles] = useState([]);
  const [channels, setChannels] = useState({ email: true, inApp: true });
  const [isSending, setIsSending] = useState(false);
  const [logs, setLogs] = useState([]);

  useEffect(() => {
    if (activeTab === 'log') {
      fetchLogs();
    }
  }, [activeTab]);

  async function fetchLogs() {
    try {
      setLogs(await api.communications.logs());
    } catch (err) {
      console.error('Failed to fetch logs', err);
    }
  }

  function toggleGroup(id) {
    // A category ticks or clears the groups under it. Its own id is never sent:
    // the route reads "portfolio" as internal users only and "role" as traders only.
    const category = RECIPIENT_GROUPS.find(g => g.id === id);
    if (category) {
      const childIds = category.children.map(c => c.id);
      setSelectedGroups(prev => {
        const allOn = childIds.every(c => prev.includes(c));
        return allOn ? prev.filter(g => !childIds.includes(g)) : Array.from(new Set([...prev, ...childIds]));
      });
      return;
    }
    setSelectedGroups(prev => 
      prev.includes(id) ? prev.filter(g => g !== id) : [...prev, id]
    );
  }

  function selectAllInCategory(categoryId) {
    const category = RECIPIENT_GROUPS.find(g => g.id === categoryId);
    if (!category) return;
    const allChildIds = category.children.map(c => c.id);
    setSelectedGroups(prev => {
      const set = new Set([...prev, ...allChildIds]);
      return Array.from(set);
    });
  }

  function handleTemplateSelect(e) {
    const tmplId = e.target.value;
    if (!tmplId) return;
    const tmpl = TEMPLATES.find(t => t.id === tmplId);
    if (tmpl) {
      setSubject(tmpl.subject);
      setBodyHtml(tmpl.body);
    }
  }

  function handleFileChange(e) {
    if (e.target.files) {
      setFiles(Array.from(e.target.files));
    }
  }

  async function handleSend(e) {
    e.preventDefault();
    if (!subject.trim() || !bodyHtml.trim() || selectedGroups.length === 0) {
      showAlert('Add a subject and a message, and tick at least one recipient group, before sending.');
      return;
    }
    if (!channels.email && !channels.inApp) {
      showAlert('Tick at least one dispatch channel (Email or In-App) before sending.');
      return;
    }

    const formData = new FormData();
    formData.append('subject', subject);
    formData.append('body_html', bodyHtml);
    formData.append('target_groups', JSON.stringify(selectedGroups));
    
    const activeChannels = [];
    if (channels.email) activeChannels.push('email');
    if (channels.inApp) activeChannels.push('in_app');
    formData.append('channels', JSON.stringify(activeChannels));
    
    files.forEach(file => {
      formData.append('files', file);
    });

    setIsSending(true);
    try {
      const res = await api.communications.broadcast(formData);

      // SMTP mode hands the mail to the mail server; otherwise it waits in the outbox.
      const sentBySmtp = res.email_status?.mode === 'SMTP';
      const emailCount = res.email_status?.recipients_count || 0;
      const notifCount = res.in_app_status?.notifications_count || 0;

      let msg = 'Broadcast sent.\n\n';
      if (channels.inApp) {
        msg += `In-App: posted to the Broadcast Board, with ${notifCount} user notification(s).\n`;
      }
      if (channels.email) {
        msg += sentBySmtp
          ? `Email: sent to ${emailCount} recipient(s) through the SMTP server.\n`
          : `Email: queued in the outbox for ${emailCount} recipient(s); it has not been sent yet.\n`;
      }

      showAlert(msg);
      setSubject('');
      setBodyHtml('');
      setSelectedGroups([]);
      setFiles([]);
      setChannels({ email: true, inApp: true });
    } catch (err) {
      console.error(err);
      showAlert(err.response?.data?.error || 'The broadcast was not sent. Check your connection and try again.');
    } finally {
      setIsSending(false);
    }
  }

  return (
    <div style={{ padding: 20 }}>
      <PageHeader title="Client Bulk Communication Hub" />
      
      <Tabs label="Bulk communication sections" style={{ marginTop: 20 }}>
        <Tab active={activeTab === 'compose'} onClick={() => setActiveTab('compose')}>Compose Broadcast</Tab>
        <Tab active={activeTab === 'log'} onClick={() => setActiveTab('log')}>Communication Log</Tab>
      </Tabs>

      {activeTab === 'compose' && (
        <div style={{ display: 'grid', gridTemplateColumns: '320px 1fr', gap: 20, marginTop: 20 }}>
          
          {/* Left Sidebar: Recipient Group Selector */}
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15, borderBottom: '1px solid var(--border)', paddingBottom: 10 }}>
              <h3 style={{ margin: 0, fontSize: 16 }}>Recipient Groups</h3>
            </div>
            
            <div style={{ marginBottom: 15, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button type="button" className="btn btn-sm" onClick={() => selectAllInCategory('portfolio')}>Select All Portfolios</button>
              <button type="button" className="btn btn-sm" onClick={() => selectAllInCategory('role')}>Select All Roles</button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => setSelectedGroups([])}>Clear All</button>
            </div>

            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
              {RECIPIENT_GROUPS.map(group => (
                <TreeCheckbox key={group.id} node={group} selected={selectedGroups} toggle={toggleGroup} />
              ))}
            </div>
          </Card>

          {/* Right Panel: Composition */}
          <Card>
            <form onSubmit={handleSend} style={{ display: 'flex', flexDirection: 'column', gap: 15 }}>
              
              <div style={{ background: 'var(--slate-50)', padding: 15, borderRadius: 6, border: '1px solid var(--border)' }}>
                <label style={{ display: 'block', marginBottom: 5, fontWeight: 600 }} htmlFor="bulkcommunications-load-from-template">Load from Template:</label>
                <select id="bulkcommunications-load-from-template" name="template" className="input" onChange={handleTemplateSelect} defaultValue="">
                  <option value="" disabled>-- Select a Template --</option>
                  {TEMPLATES.map(t => (
                    <option key={t.id} value={t.id}>{t.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', marginBottom: 5, fontWeight: 600 }} htmlFor="bulkcommunications-subject">Subject:</label>
                <input id="bulkcommunications-subject"
                  type="text"
                  name="subject"
                  autoComplete="off"
                  className="input" 
                  style={{ width: '100%' }}
                  value={subject} 
                  onChange={e => setSubject(e.target.value)}
                  placeholder="e.g. Gate Closure Warning for RTM – NRPC Region…"
                />
              </div>
              
              <div>
                <label style={{ display: 'block', marginBottom: 5, fontWeight: 600 }} htmlFor="bulkcommunications-attachments">Attachments:</label>
                <input id="bulkcommunications-attachments"
                  type="file"
                  name="attachments"
                  multiple
                  onChange={handleFileChange}
                  className="input"
                />
                {files.length > 0 && (
                  <div style={{ marginTop: 5, fontSize: 14, color: 'var(--text-muted)' }}>
                    {files.length} file(s) selected
                  </div>
                )}
              </div>

              <div>
                <span id="broadcast-body-label" style={{ display: 'block', marginBottom: 5, fontWeight: 600 }}>Message Body:</span>
                {/* Quill renders a contenteditable, not a form control, so a
                    <label htmlFor> has nothing to bind to — the region carries
                    the name instead. */}
                <div role="group" aria-labelledby="broadcast-body-label" style={{ height: 300, marginBottom: 50 }}>
                  <ReactQuill 
                    theme="snow" 
                    value={bodyHtml} 
                    onChange={setBodyHtml}
                    modules={MODULES}
                    formats={FORMATS}
                    style={{ height: '100%' }}
                  />
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap', background: 'var(--slate-50)', padding: 15, borderRadius: 6 }}>
                <strong>Dispatch Channels:</strong>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input type="checkbox" name="channel_email" checked={channels.email} onChange={e => setChannels(p => ({ ...p, email: e.target.checked }))} />
                  Send via Email
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                  <input type="checkbox" name="channel_in_app" checked={channels.inApp} onChange={e => setChannels(p => ({ ...p, inApp: e.target.checked }))} />
                  Send In-App Notification (Dashboard Alert)
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-start', paddingTop: 5 }}>
                <button type="submit" className="btn btn-primary" disabled={isSending}>
                  {isSending ? 'Sending…' : 'Send Broadcast'}
                </button>
              </div>
            </form>
          </Card>
        </div>
      )}

      {activeTab === 'log' && (
        <Card style={{ marginTop: 20 }}>
          <h3 style={{ marginTop: 0, marginBottom: 15 }}>Communication Audit Log</h3>
          <div style={{ overflowX: 'auto' }}>
          <table className="table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th scope="col">Sent At</th>
                <th scope="col">Subject</th>
                <th scope="col">Sender</th>
                <th scope="col">Channels</th>
                <th scope="col">Recipients (Groups)</th>
                <th scope="col">Attachments</th>
              </tr>
            </thead>
            <tbody>
              {logs.length === 0 ? (
                <tr>
                  <td colSpan="6" style={{ textAlign: 'center', padding: 20 }}>No broadcast has been sent yet. Broadcasts sent from Compose Broadcast are listed here.</td>
                </tr>
              ) : (
                logs.map(log => {
                  let channels = [];
                  try { channels = JSON.parse(log.channels || '["email"]'); } catch(e){}
                  let targetGroups = [];
                  try { targetGroups = JSON.parse(log.target_groups || '[]'); } catch(e){}
                  let attachments = [];
                  try { attachments = JSON.parse(log.attachment_paths || '[]'); } catch(e){}

                  return (
                    <tr key={log.id}>
                      <td style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{new Date(log.sent_at).toLocaleString()}</td>
                      <td style={{ fontWeight: 500 }}>{log.subject}</td>
                      <td>{log.sender_name || log.sender_id}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                          {channels.map(ch => (
                            <span key={ch} style={{ background: 'var(--border)', padding: '2px 6px', borderRadius: 4, fontSize: 13 }}>
                              {ch}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td>{targetGroups.length} group(s) selected</td>
                      <td>{attachments.length} file(s)</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          </div>
        </Card>
      )}
    </div>
  );
}
