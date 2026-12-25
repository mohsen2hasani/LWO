'use strict';
'require view';
'require form';
'require poll';
'require rpc';
'require ui';

/* SPDX-License-Identifier: GPL-3.0-or-later */

var callRotation = rpc.declare({ object: 'luci.lwo', method: 'rotation' });
var callRotate   = rpc.declare({ object: 'luci.lwo', method: 'rotate' });
var callTest     = rpc.declare({ object: 'luci.lwo', method: 'test' });

// Suggestions for the site list. Pages that answer 403 to everyone don't belong here.
var SITES = [
	'https://claude.ai/login',
	'https://api.anthropic.com/v1/models',
	'https://gemini.google.com/app',
	'https://aistudio.google.com/',
	'https://notebooklm.google.com/',
	'https://www.google.com/search?q=weather',
	'https://accounts.google.com/ServiceLogin',
	'https://www.youtube.com/',
	'https://mail.google.com/',
	'https://drive.google.com/',
	'https://play.google.com/store',
	'https://www.cloudflare.com/',
	'https://dash.cloudflare.com/login',
	'https://developers.cloudflare.com/',
	'https://community.cloudflare.com/',
	'https://challenges.cloudflare.com/turnstile/v0/api.js'
];

function ago(now, ts) {
	var d = Math.max(0, now - ts);
	if (d < 60) return _('%d seconds ago').format(d);
	if (d < 3600) return _('%d minutes ago').format(Math.floor(d / 60));
	return _('%d hours ago').format(Math.floor(d / 3600));
}

function badge(text, color) {
	return E('span', {
		'style': 'color:#fff;padding:2px 8px;border-radius:3px;white-space:nowrap;background:' + color
	}, text);
}

function siteBadge(answer) {
	if (answer === '403-challenge')
		return badge(_('OK (browser check)'), '#4caf50');
	if (answer === '000' || answer === '')
		return badge(_('no answer'), '#ff9800');
	if (answer === '403' || answer === '429' || /-blocked$/.test(answer))
		return badge(_('blocked: %s').format(answer), '#f44336');
	return badge(_('OK (%s)').format(answer), '#4caf50');
}

function row(label, value) {
	return E('tr', { 'class': 'tr' }, [
		E('td', { 'class': 'td left', 'width': '33%' }, label),
		E('td', { 'class': 'td left' }, value)
	]);
}

function renderStatus(st) {
	var verdict = {
		ok: badge(_('clean'), '#4caf50'),
		block: badge(_('blocked by a site'), '#f44336'),
		timeout: badge(_('no block, but a site did not answer'), '#ff9800'),
		nodata: badge(_('no data passes'), '#f44336')
	}[st.verdict];

	var rows = [
		row(_('State'), st.busy ? badge(_('working...'), '#2196f3') :
			(st.watching ? _('waiting for the next check') : _('automatic checks are off'))),
		row(_('Active relay'), st.active || '-')
	];
	if (st.tested) {
		rows.push(row(_('Last test'), ago(st.now, st.tested)));
		rows.push(row(_('Exit IP'), st.exit_ip + (st.relay !== st.active ?
			' ' + _('(tested on relay %s)').format(st.relay) : '')));
		rows.push(row(_('Result'), verdict || '-'));
		(st.sites || []).forEach(function(s) {
			var i = s.indexOf('=');
			rows.push(row(s.slice(0, i), siteBadge(s.slice(i + 1))));
		});
	} else {
		rows.push(row(_('Last test'), _('not tested since the router started')));
	}
	return E('table', { 'class': 'table' }, rows);
}

return view.extend({
	load: function() {
		return L.resolveDefault(callRotation(), {});
	},

	render: function(st) {
		var m, s, o;
		var status = E('div', {}, renderStatus(st));
		var buttons = [];

		function refresh() {
			return L.resolveDefault(callRotation(), null).then(function(fresh) {
				if (!fresh) return;
				status.replaceChildren(renderStatus(fresh));
				buttons.forEach(function(b) { b.disabled = !!fresh.busy; });
			});
		}

		function action(label, cls, call, note) {
			var b = E('button', {
				'class': 'btn cbi-button ' + cls,
				'disabled': st.busy ? '' : null,
				'click': function(ev) {
					ev.preventDefault();
					buttons.forEach(function(x) { x.disabled = true; });
					return call().then(function() {
						ui.addNotification(null, E('p', note), 'info');
						window.setTimeout(refresh, 2000);
					});
				}
			}, label);
			buttons.push(b);
			return b;
		}

		m = new form.Map('lwo', _('IP rotation'),
			_('Tests the sites below from the current exit IP and moves to another relay when one of ' +
			  'them blocks it. The next relay is tested first, while the internet stays up; only the ' +
			  'switch itself interrupts it for a few seconds.'));

		s = m.section(form.NamedSection, 'main', 'lwo', _('Settings'));
		s.anonymous = true;
		s.addremove = false;

		o = s.option(form.Flag, 'auto_rotate', _('Automatic rotation'),
			_('Off: nothing is tested or changed by itself; the buttons below still work.'));
		o.rmempty = false;

		o = s.option(form.Value, 'access_interval', _('Test the exit IP every'),
			_('Pick one or type a number of seconds. One test loads every site in the list once.'));
		o.value('600', _('10 minutes'));
		o.value('900', _('15 minutes'));
		o.value('1800', _('30 minutes'));
		o.value('3600', _('1 hour'));
		o.value('10800', _('3 hours'));
		o.value('21600', _('6 hours'));
		o.value('43200', _('12 hours'));
		o.value('86400', _('24 hours'));
		o.value('0', _('Never'));
		o.datatype = 'or(0,and(uinteger,min(300)))';
		o.default = '1800';
		o.rmempty = false;
		o.depends('auto_rotate', '1');
		o.retain = true; // switching it off must not forget the values

		o = s.option(form.Value, 'rotate_every', _('Also change the IP every'),
			_('Changes the IP on a schedule, even if nothing blocks it. Pick one or type a number of hours.'));
		o.value('0', _('Never, only when blocked'));
		o.value('6', _('6 hours'));
		o.value('12', _('12 hours'));
		o.value('24', _('1 day'));
		o.value('72', _('3 days'));
		o.value('168', _('1 week'));
		o.datatype = 'uinteger';
		o.default = '0';
		o.rmempty = false;
		o.depends('auto_rotate', '1');
		o.retain = true; // switching it off must not forget the values

		o = s.option(form.DynamicList, 'access_url', _('Sites to test'),
			_('A site blocks the IP if it answers 403, 429 or a "blocked" / "not available in your ' +
			  'country" page, twice in a row. A Cloudflare browser check or a timeout does not count. ' +
			  'These sites are also used by the access check of <em>Update relay list</em>.'));
		SITES.forEach(function(u) { o.value(u); });
		o.placeholder = 'https://claude.ai/login';
		o.validate = function(section_id, value) {
			return !value || /^https?:\/\/[^\s]+$/.test(value) || _('Enter a full address, starting with https://');
		};

		o = s.option(form.Value, 'rotate_max_moves', _('Give up after'),
			_('Number of relays that may turn out bad after the switch. Each one interrupts the ' +
			  'internet, then the old relay comes back.'));
		o.datatype = 'range(1,20)';
		o.default = '2';
		o.rmempty = false;

		o = s.option(form.Value, 'rotate_backoff', _('Then wait (hours)'),
			_('Pause before the next automatic test when no better relay was found.'));
		o.datatype = 'range(1,168)';
		o.default = '6';
		o.rmempty = false;
		o.depends('auto_rotate', '1');
		o.retain = true; // switching it off must not forget the values

		return m.render().then(function(mapEl) {
			poll.add(refresh, 5);
			return E([], [
				mapEl,
				E('div', { 'class': 'cbi-section' }, [
					E('h3', {}, _('Current IP')),
					status,
					E('div', { 'class': 'cbi-value' }, [
						action(_('Test this IP now'), 'cbi-button-neutral', callTest,
							_('Testing the current IP. This takes up to a minute; the result shows here.')), ' ',
						action(_('Change IP now'), 'cbi-button-apply', callRotate,
							_('Testing the next relays, then switching to the first clean one. This takes about ' +
							  'a minute or two. Details are in the Logs tab.'))
					])
				])
			]);
		});
	}
});
