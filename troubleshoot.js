// troubleshoot.js - click-through decision tree for "no internet".
// Kept in its own file (not inline) so the page can use a strict Content-Security-Policy.
(function () {
  'use strict';
  // Each node is a question (options lead to other nodes) or a result.
  // `cmds` are shown as code; text is always inserted with textContent.
  var TREE = {
    start: {
      title: 'Does the computer show as connected?',
      text: 'Look for the Wi-Fi or Ethernet icon in the taskbar. Airplane mode must be off and there should be no red cross.',
      step: 1,
      options: [
        { label: 'Yes, it shows connected', next: 'ip' },
        { label: 'No, not connected', next: 'fixLink' }
      ]
    },
    fixLink: {
      title: 'Get the computer connected',
      text: 'Try these, then check the icon again.',
      step: 1,
      actions: [
        'Turn airplane mode off and make sure Wi-Fi is switched on.',
        'Ethernet: reseat both ends of the cable or try another cable or port.',
        'Wi-Fi: forget the network and join it again.',
        'Restart the computer if the adapter is missing.'
      ],
      options: [
        { label: 'Now connected', next: 'ip' },
        { label: 'Still not connected', next: 'escAdapter' }
      ]
    },
    ip: {
      title: 'Does the computer have a valid IP address?',
      text: 'Open a terminal and look at the IPv4 address of your active connection.',
      step: 2,
      cmds: ['ipconfig'],
      options: [
        { label: 'Normal address (e.g. 192.168.x.x or 10.x.x.x)', next: 'gateway' },
        { label: 'Starts with 169.254 or has no address', next: 'fixApipa' }
      ]
    },
    fixApipa: {
      title: '169.254.x.x means the router did not hand out an address',
      text: 'This is an APIPA address: the computer asked for an address (DHCP) and nobody answered.',
      step: 2,
      actions: [
        'Disconnect and reconnect (or toggle Wi-Fi off and on).',
        'Restart the router. Wait about two minutes for it to finish starting.',
        'Try another cable or Wi-Fi network to rule out the link.'
      ],
      options: [
        { label: 'Got a normal address', next: 'gateway' },
        { label: 'Still 169.254.x.x', next: 'escDhcp' }
      ]
    },
    gateway: {
      title: 'Can you reach the router (default gateway)?',
      text: 'Find "Default Gateway" in the ipconfig output, then ping it.',
      step: 3,
      cmds: ['ping <default gateway address>'],
      options: [
        { label: 'Replies received', next: 'internetIp' },
        { label: 'Timed out or unreachable', next: 'fixGateway' }
      ]
    },
    fixGateway: {
      title: 'The router is not answering',
      text: 'The problem is between this computer and the router.',
      step: 3,
      actions: [
        'Check that the router is powered on with its lights on.',
        'Move closer to the Wi-Fi, or check the Ethernet cable.',
        'Power-cycle the router: off for 30 seconds, then on.',
        'Check whether other devices can reach the network.'
      ],
      options: [
        { label: 'Router reachable now', next: 'internetIp' },
        { label: 'Still no reply', next: 'escRouter' }
      ]
    },
    internetIp: {
      title: 'Can you reach the internet by IP address?',
      text: 'This test does not use DNS, so it shows whether traffic leaves your network.',
      step: 4,
      cmds: ['ping 1.1.1.1'],
      options: [
        { label: 'Replies received', next: 'dns' },
        { label: 'Timed out', next: 'fixIsp' }
      ]
    },
    fixIsp: {
      title: 'Router works but the internet does not',
      text: 'Likely a modem, ISP or WAN problem, or a VPN/firewall blocking traffic.',
      step: 4,
      actions: [
        'Restart the modem and router (modem first).',
        'Check the modem for a WAN/Internet light and the ISP status page.',
        'Disconnect any VPN and test again.',
        'Check whether other devices also have no internet.'
      ],
      options: [
        { label: 'Internet works now', next: 'dns' },
        { label: 'Still no replies', next: 'escIsp' }
      ]
    },
    dns: {
      title: 'Do websites open by name?',
      text: 'Try a website or ping a name.',
      step: 5,
      cmds: ['ping one.one.one.one'],
      options: [
        { label: 'Yes, names work', next: 'okAll' },
        { label: 'No, names fail but 1.1.1.1 works', next: 'fixDns' }
      ]
    },
    fixDns: {
      title: 'This is a DNS problem',
      text: 'Internet works by IP, so name lookup is failing.',
      step: 5,
      actions: [
        'Clear the local DNS cache.',
        'Set the adapter DNS to 1.1.1.1 and 1.0.0.1 (or let the router provide it).',
        'Restart the router in case its DNS forwarder is stuck.'
      ],
      cmds: ['ipconfig /flushdns'],
      options: [
        { label: 'Names work now', next: 'okAll' },
        { label: 'Still failing', next: 'escDns' }
      ]
    },
    okAll: {
      kind: 'ok',
      title: 'The network path looks healthy',
      text: 'If one site or app still fails, the problem is likely with that service, a browser extension, a proxy or a local firewall rule. Try another browser or device.'
    },
    escAdapter: {
      kind: 'escalate',
      title: 'Escalate: network adapter problem',
      text: 'Log a helpdesk ticket. Include the adapter name, whether it appears in Device Manager, and what you tried.'
    },
    escDhcp: {
      kind: 'escalate',
      title: 'Escalate: DHCP is not answering',
      text: 'Log a ticket for the network team. Include the router model, the 169.254 address, and whether other devices get addresses.'
    },
    escRouter: {
      kind: 'escalate',
      title: 'Escalate: router unreachable',
      text: 'Log a ticket. Note the router lights, which devices are affected, and what you tried.'
    },
    escIsp: {
      kind: 'escalate',
      title: 'Escalate: possible ISP outage',
      text: 'Contact the ISP with the modem light status and the time the problem started, and log a ticket.'
    },
    escDns: {
      kind: 'escalate',
      title: 'Escalate: DNS still failing',
      text: 'Log a ticket with the DNS servers shown by ipconfig /all and the results of the name lookups you tried.'
    }
  };

  var current = 'start';
  var path = [];   // [{ node, answer }]
  var $ = function (id) { return document.getElementById(id); };

  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

  function render(focus) {
    var node = TREE[current];
    var card = $('card');
    card.className = 'panel' + (node.kind === 'ok' ? ' result-ok' : node.kind === 'escalate' ? ' result-escalate' : '');
    $('progress').textContent = node.step ? 'Step ' + node.step + ' of 5' : (node.kind === 'ok' ? 'Done' : 'Next: log a ticket');
    $('title').textContent = node.title;
    $('text').textContent = node.text || '';

    var actions = $('actions'); clear(actions);
    (node.actions || []).forEach(function (a) {
      var li = document.createElement('li'); li.textContent = a; actions.appendChild(li);
    });
    (node.cmds || []).forEach(function (c) {
      var li = document.createElement('li'); li.style.listStyle = 'none';
      var code = document.createElement('code'); code.textContent = c;
      li.appendChild(code); actions.appendChild(li);
    });

    var answers = $('answers'); clear(answers);
    (node.options || []).forEach(function (o, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn' + (i === 0 ? ' primary' : '');
      b.textContent = o.label;
      b.addEventListener('click', function () {
        path.push({ node: current, answer: o.label });
        current = o.next;
        render(true);
      });
      answers.appendChild(b);
    });

    $('back').disabled = path.length === 0;

    var trail = $('trail'); clear(trail);
    if (!path.length) {
      var li0 = document.createElement('li'); li0.textContent = 'Nothing answered yet.'; trail.appendChild(li0);
    }
    path.forEach(function (p) {
      var li = document.createElement('li');
      li.textContent = TREE[p.node].title + ' → ' + p.answer;
      trail.appendChild(li);
    });

    if (focus) $('title').focus();
  }

  $('back').addEventListener('click', function () {
    var last = path.pop();
    if (last) { current = last.node; render(true); }
  });
  $('restart').addEventListener('click', function () {
    path = []; current = 'start'; render(true);
  });

  render(false);
})();
