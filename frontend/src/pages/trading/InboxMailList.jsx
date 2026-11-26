import React, { useState, useEffect } from 'react';
import { api } from '../../api/client.js';
import { PageHeader, Card } from '../../components/ui.jsx';
import { useNavigate } from 'react-router-dom';
import { ChevronDown, ChevronRight, Paperclip } from 'lucide-react';
import { useUrlState } from '../../lib/useUrlState.js';
import { showAlert, askConfirm } from '../../lib/dialogs.js';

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

function TreeCheckbox({ node, selected, toggle }) {
  const isChecked = selected.includes(node.id);
  const [expanded, setExpanded] = useState(true);
  const boxId = `bcast-group-${node.id}`;

  return (
    <div style={{ marginLeft: 20, marginTop: 5 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {node.children && (
          <button
            type="button"
            onClick={() => setExpanded(!expanded)}
            aria-expanded={expanded}
            aria-label={`${expanded ? 'Collapse' : 'Expand'} ${node.label}`}
            style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, width: 18, color: 'inherit', display: 'inline-flex' }}
          >
            {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
          </button>
        )}
        {!node.children && <span aria-hidden="true" style={{ width: 18 }}></span>}
        <input
          type="checkbox"
          id={boxId}
          name="broadcast-group"
          value={node.id}
          checked={isChecked}
          onChange={() => toggle(node.id)}
        />
        <label htmlFor={boxId} style={{ cursor: 'pointer' }}>{node.label}</label>
      </div>
      {expanded && node.children && (
        <div style={{ borderLeft: '1px dashed var(--slate-200)', marginLeft: 8 }}>
          {node.children.map(child => (
            <TreeCheckbox key={child.id} node={child} selected={selected} toggle={toggle} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function InboxMailList() {
  const navigate = useNavigate();
  const [messages, setMessages] = useState([]);
  const [selectedGroups, setSelectedGroups] = useState([]);
  const [selectedMessages, setSelectedMessages] = useState([]);
  // Search and date live in the URL so a reload or a shared link keeps them.
  const [searchQuery, setSearchQuery] = useUrlState('q', '');
  const [filterDate, setFilterDate] = useUrlState('date', '');
  const [expandedRow, setExpandedRow] = useState(null);

  useEffect(() => {
    fetchInbox();
  }, []);

  async function fetchInbox() {
    try {
      setMessages(await api.communications.inbox());
    } catch (err) {
      console.error('Failed to fetch inbox', err);
    }
  }

  function toggleGroup(id) {
    setSelectedGroups(prev => 
      prev.includes(id) ? prev.filter(g => g !== id) : [...prev, id]
    );
  }

  function toggleMessageSelection(id) {
    setSelectedMessages(prev => 
      prev.includes(id) ? prev.filter(m => m !== id) : [...prev, id]
    );
  }

  async function handleRemoveFromLog() {
    if (selectedMessages.length === 0) return;
    if (!(await askConfirm(`Remove ${selectedMessages.length} broadcast(s) from the log? They stay on the audit record; they are only hidden from your own list.`))) return;

    try {
      for (const msgId of selectedMessages) {
        await api.communications.hide(msgId);
      }
      setSelectedMessages([]);
      fetchInbox(); // Refresh
    } catch (error) {
      console.error('Remove from log error', error);
      showAlert('Could not remove the selected broadcasts from the log. Reload the page and try again.');
    }
  }

  const filteredMessages = messages.filter(msg => {
    if (searchQuery && !msg.subject.toLowerCase().includes(searchQuery.toLowerCase())) return false;
    if (filterDate && !msg.sent_at.startsWith(filterDate)) return false;
    
    // In a real scenario, this would filter based on actual user mapping.
    // Here we filter by selected target_groups locally for demo purposes.
    if (selectedGroups.length > 0) {
      let targets = [];
      try { targets = JSON.parse(msg.target_groups || '[]'); } catch(e){}
      const intersects = selectedGroups.some(g => targets.includes(g));
      if (!intersects) return false;
    }
    return true;
  });

  return (
    <div style={{ padding: 20 }}>
      <PageHeader title="Broadcast Log" subtitle="Broadcasts sent from Bulk Communications. Personal messages are in Mail." />

      {/* Top Action Bar */}
      <Card style={{ marginBottom: 20, background: 'var(--slate-50)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-primary" onClick={() => navigate('/trading/bulk-communications')}>New Broadcast</button>
            <button type="button" className="btn btn-ghost" onClick={() => fetchInbox()}>Refresh</button>
            <button type="button" className="btn btn-danger" onClick={handleRemoveFromLog} disabled={selectedMessages.length === 0}>
              {selectedMessages.length > 0 ? `Remove ${selectedMessages.length} from Log` : 'Remove from Log'}
            </button>
          </div>

          <div style={{ display: 'flex', gap: 15, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <label htmlFor="bcast-date" style={{ fontWeight: 700 }}>Date</label>
              <input id="bcast-date" name="bcast-date" type="date" className="input" value={filterDate} onChange={e => setFilterDate(e.target.value)} />
            </div>
            {/* The list filters as you type, so there is no separate Search button. */}
            <input
              type="search"
              name="bcast-search"
              aria-label="Search by subject"
              autoComplete="off"
              className="input"
              placeholder="Search subject…"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
            />
          </div>
        </div>
      </Card>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>

        {/* Left Sidebar: Group Filter */}
        <div style={{ flex: '1 1 260px', maxWidth: '100%' }}>
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15, borderBottom: '1px solid var(--border)', paddingBottom: 10 }}>
            <h3 style={{ margin: 0, fontSize: 16 }}>Group Filters</h3>
          </div>
          <p style={{ fontSize: 14, color: 'var(--slate-600)', marginTop: 0 }}>Tick a group to show only broadcasts sent to it.</p>
          <div role="group" aria-label="Recipient groups">
            {RECIPIENT_GROUPS.map(group => (
              <TreeCheckbox key={group.id} node={group} selected={selectedGroups} toggle={toggleGroup} />
            ))}
          </div>
        </Card>
        </div>

        {/* Right Panel: Data Grid */}
        <div style={{ flex: '999 1 480px', minWidth: 0 }}>
        <Card>
          <div style={{ overflowX: 'auto' }}>
          <table className="table" style={{ width: '100%' }}>
            <thead>
              <tr style={{ background: 'var(--slate-100)' }}>
                <th scope="col" style={{ width: 40 }}><input type="checkbox" name="select-all" aria-label="Select every broadcast shown" onChange={e => setSelectedMessages(e.target.checked ? filteredMessages.map(m=>m.id) : [])} checked={filteredMessages.length > 0 && selectedMessages.length === filteredMessages.length} /></th>
                <th scope="col">Subject</th>
                <th scope="col">Sender</th>
                <th scope="col">Date</th>
                <th scope="col" style={{ textAlign: 'center' }}>Attachments</th>
              </tr>
            </thead>
            <tbody>
              {filteredMessages.length === 0 ? (
                <tr>
                  <td colSpan="5" style={{ textAlign: 'center', padding: 40, color: 'var(--slate-500)' }}>
                    {messages.length === 0
                      ? 'No broadcasts have been sent yet. Use New Broadcast to send one.'
                      : 'No broadcasts match these filters. Clear the date, the search or the group ticks to see them all.'}
                  </td>
                </tr>
              ) : (
                filteredMessages.map(msg => {
                  let attachments = [];
                  try { attachments = JSON.parse(msg.attachment_paths || '[]'); } catch(e){}
                  const isExpanded = expandedRow === msg.id;

                  return (
                    <React.Fragment key={msg.id}>
                      <tr style={{ cursor: 'pointer', background: isExpanded ? 'var(--t-blue-50)' : 'var(--surface)' }}>
                        <td><input type="checkbox" name="select-broadcast" aria-label={`Select ${msg.subject}`} checked={selectedMessages.includes(msg.id)} onChange={() => toggleMessageSelection(msg.id)} /></td>
                        <td style={{ fontWeight: 500 }}>
                          <button
                            type="button"
                            className="btn-link"
                            aria-expanded={isExpanded}
                            onClick={() => setExpandedRow(isExpanded ? null : msg.id)}
                            style={{ fontWeight: 500, textAlign: 'left' }}
                          >
                            {msg.subject}
                          </button>
                        </td>
                        <td onClick={() => setExpandedRow(isExpanded ? null : msg.id)}>{msg.sender_name || msg.sender_id}</td>
                        <td onClick={() => setExpandedRow(isExpanded ? null : msg.id)}>{msg.sent_at.substring(0, 10)}</td>
                        <td style={{ textAlign: 'center' }} onClick={() => setExpandedRow(isExpanded ? null : msg.id)}>
                          {attachments.length > 0
                            ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Paperclip size={14} aria-hidden="true" />{attachments.length}</span>
                            : <span aria-label="No attachments">—</span>}
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td colSpan="5" style={{ padding: 0 }}>
                            <div style={{ padding: '20px 40px', background: 'var(--slate-50)', borderBottom: '1px solid var(--border)' }}>
                              <div dangerouslySetInnerHTML={{ __html: msg.body_html }} style={{ background: 'var(--surface)', padding: 15, borderRadius: 4, border: '1px solid var(--border)', minHeight: 100 }} />
                              {attachments.length > 0 && (
                                <div style={{ marginTop: 15 }}>
                                  <strong>Attachments:</strong>
                                  <ul style={{ paddingLeft: 20, marginTop: 5 }}>
                                    {attachments.map((path, idx) => (
                                      <li key={idx}>
                                        <a href={path} target="_blank" rel="noreferrer" style={{ color: 'var(--on-blue)' }}>Download File {idx + 1}</a>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
          </div>
        </Card>
        </div>
      </div>
    </div>
  );
}
