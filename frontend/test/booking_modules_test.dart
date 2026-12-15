import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'package:bleiben/core/network/api_client.dart';
import 'package:bleiben/core/storage/session_store.dart';
import 'package:bleiben/features/auth/auth_controller.dart';
import 'package:bleiben/features/bookings/bookings_api.dart';
import 'package:bleiben/features/host/host_control_center.dart';

const _all = [
  'org.read', 'properties.read', 'properties.write', 'calendar.read', 'calendar.write', 'bookings.read', 'bookings.write',
  'bookings.cancel', 'expenses.read', 'expenses.write', 'dashboard.read', 'messages.read', 'messages.write',
  'channels.read', 'channels.write', 'notifications.read', 'org.update', 'billing.manage',
];

String _d(int n) => ymd(DateTime.now().add(Duration(days: n)));

Map<String, dynamic> _booking({String status = 'confirmed'}) => {
      'id': 7,
      'code': 'BLB-ABC123',
      'status': status,
      'trip_status': 'upcoming',
      'source': 'phone',
      'source_label': 'Phone',
      'property': {'id': 1, 'title': 'Pine Cottage'},
      'room': {'id': 11, 'name': 'Deluxe'},
      'check_in': _d(1),
      'check_out': _d(3),
      'nights': 2,
      'guest': {'name': 'Ravi Kumar', 'phone': '+91 98111 11111', 'email': ''},
      'adults': 2,
      'children': 0,
      'total': 8000,
      'paid': 3000,
      'balance': 5000,
      'payment_status': 'partial',
      'payments': [
        {'amount': 3000, 'method': 'upi', 'kind': 'payment', 'at': '2026-11-14T10:00:00Z', 'by': 'Asha Rao'}
      ],
      'events': [
        {'at': '2026-11-14T10:00:00Z', 'by': 'Asha Rao', 'action': 'created', 'detail': 'Phone'}
      ],
      'notes': '',
      'booked_at': '2026-11-14T10:00:00Z',
    };

class FakeHostApi {
  final requests = <String>[];
  bool notificationsRead = false;
  bool conflictResolved = false;
  bool requestAccepted = false;
  List<Map<String, dynamic>> channels = [];
  Map<String, dynamic> billing = {
    'status': 'trialing',
    'status_ends': _d(10),
    'reason': null,
    'plan': null,
    'plan_name': 'Free trial',
    'interval': null,
    'units': 0,
    'trial_ends_at': _d(10),
    'current_period_end': null,
    'cancel_at_period_end': false,
    'read_only': false,
    'bookable': true,
    'features': ['dashboard', 'calendar', 'expenses', 'inbox'],
    'limits': {'max_properties': null, 'max_units': 20},
    'usage': {'properties': 1, 'units': 2},
    'history': [
      {'at': '2026-11-01T00:00:00Z', 'action': 'trial_started', 'detail': '14-day free trial'}
    ],
    'payment_provider': 'test',
  };
  final bodies = <String, Map<String, dynamic>>{};
  // Channel Manager catalogue (Rooms & rates).
  final cmPlans = <Map<String, dynamic>>[
    {'id': 'primary-5', 'is_primary': true, 'title': 'Deluxe - Standard', 'rate_mode': 'manual', 'sell_mode': 'per_room', 'default_rate': 5000, 'meal_type': 'none', 'meal_label': 'Room only', 'advanced': {'min_stay': 1}},
  ];
  final cmPolicies = <Map<String, dynamic>>[];

  late final client = MockClient((req) async {
    final path = req.url.path;
    requests.add('${req.method} ${req.url}');
    final body = req.body.isEmpty ? <String, dynamic>{} : jsonDecode(req.body) as Map<String, dynamic>;
    bodies['${req.method} $path'] = body;
    http.Response json(Object data, [int status = 200]) =>
        http.Response(jsonEncode(data), status, headers: {'content-type': 'application/json; charset=utf-8'});

    switch ((req.method, path)) {
      case ('GET', '/api/auth/me'):
        return json({
          'id': 1,
          'name': 'Asha Rao',
          'email': 'asha@example.com',
          'memberships': [
            {'org_id': 1, 'org_name': 'Asha Stays', 'role': 'owner', 'permissions': _all}
          ],
        });
      case ('GET', '/api/properties'):
        return json([
          {'id': 1, 'title': 'Pine Cottage', 'status': 'activated', 'room_count': 1, 'unit_count': 2}
        ]);
      case ('GET', '/api/properties/1'):
        return json({
          'id': 1,
          'title': 'Pine Cottage',
          'rooms': [
            {'id': 11, 'name': 'Deluxe', 'max_guests': 3}
          ]
        });
      case ('GET', '/api/calendar'):
        final days = [for (var i = 0; i < 15; i++) _d(i)];
        return json({
          'from': days.first,
          'to': days.last,
          'days': days,
          'total_properties': 1,
          'properties': [
            {
              'id': 1,
              'serial_id': 'HH-P-AAA111',
              'title': 'Pine Cottage',
              'city': 'Manali',
              'rooms': [
                {
                  'id': 11,
                  'name': 'Deluxe',
                  'units': 2,
                  'max_guests': 3,
                  'base_price': 4000,
                  'occupancy': 13,
                  'cells': [
                    for (final (i, d) in days.indexed)
                      {
                        'date': d,
                        'price': i == 4 ? 5000 : 4000,
                        'custom_price': i == 4,
                        'units': 2,
                        'booked': i == 1 || i == 2 ? 1 : 0,
                        'blocked': i == 6,
                        'block_reason': i == 6 ? 'Maintenance' : null,
                        'available': i == 6 ? 0 : (i == 1 || i == 2 ? 1 : 2),
                      }
                  ],
                  'bookings': [
                    {'id': 7, 'code': 'BLB-ABC123', 'guest_name': 'Ravi Kumar', 'guests': 2, 'source': 'phone', 'status': 'confirmed', 'check_in': _d(1), 'check_out': _d(3), 'balance': 5000}
                  ],
                }
              ],
            }
          ],
        });
      case ('POST', '/api/calendar/blocks'):
        return json({'blocked': 1}, 201);
      case ('GET', '/api/bookings'):
        return json({
          'items': [_booking()],
          'total': 1,
          'page': 1,
          'page_size': 25,
          'counts': {'all': 1, 'upcoming': 1, 'arriving_soon': 1, 'pending_payment': 1, 'offline': 1},
        });
      case ('GET', '/api/bookings/7'):
        return json(_booking());
      case ('POST', '/api/bookings/7/cancel'):
        return json({..._booking(status: 'cancelled'), 'cancel_reason': body['reason']});
      case ('GET', '/api/dashboard'):
        return json({
          'today': _d(0),
          'range': {'period': 'last_30', 'from': _d(-29), 'to': _d(0), 'days': 30, 'count_by': 'check_in', 'compare': {'from': _d(-59), 'to': _d(-30)}},
          'filters': {
            'cities': ['Manali'],
            'properties': [
              {'id': 1, 'title': 'Pine Cottage', 'city': 'Manali'}
            ]
          },
          'totals': {'properties': 1, 'units': 2},
          'kpis': {
            'revenue': {'value': 12000, 'stay': 11000, 'extras': 1000, 'change': 34.4},
            'expenses': {'value': 4000, 'pct_of_revenue': 33.3, 'change': -5},
            'noi': {'value': 8000, 'margin': 66.7, 'change': 4.5},
            'occupancy': {'value': 25, 'booked_nights': 15, 'available_nights': 60, 'change_pts': 2.4},
            'adr': {'value': 4000, 'change': -14.8},
            'revpar': {'value': 200, 'change': 40.9},
            'bookings': {'value': 3, 'change': null},
          },
          'today_panel': {
            'check_ins': {
              'count': 1,
              'items': [
                {'id': 7, 'code': 'BLB-ABC123', 'guest_name': 'Ravi Kumar', 'source_label': 'Phone', 'status': 'confirmed', 'check_in': _d(0), 'check_out': _d(2), 'source': 'phone'}
              ]
            },
            'check_outs': {'count': 0, 'items': []},
            'ongoing': {'count': 0, 'items': []},
            'arriving_soon': {'count': 0, 'items': []},
          },
          'sources': [
            {'source': 'direct', 'label': 'Bleiben Direct', 'bookings': 2, 'nights': 4, 'revenue': 9000, 'share_nights': 66.7, 'share_revenue': 75, 'adr': 2250, 'offline': false, 'saved_commission': 1350},
            {'source': 'airbnb', 'label': 'Airbnb', 'bookings': 1, 'nights': 2, 'revenue': 3000, 'share_nights': 33.3, 'share_revenue': 25, 'adr': 1500, 'offline': false, 'saved_commission': 0},
          ],
          'money': [
            {'category': 'Rent', 'amount': 3000, 'share': 75},
            {'category': 'Laundry', 'amount': 1000, 'share': 25},
          ],
          'properties': [
            {'id': 1, 'title': 'Pine Cottage', 'city': 'Manali', 'revenue': 12000, 'occupancy': 25, 'adr': 4000, 'expenses': 4000, 'expense_pct': 33.3, 'bookings': 3}
          ],
          'monthly': {
            'year': 2026,
            'years': [2026],
            'months': [for (var m = 1; m <= 12; m++) {'month': '2026-${m.toString().padLeft(2, '0')}', 'revenue': m * 1000, 'expenses': m * 300, 'noi': m * 700, 'margin': 70}],
          },
          'outlook': [
            for (var w = 0; w < 13; w++)
              {'from': _d(w * 7), 'to': _d(w * 7 + 6), 'booked_nights': 3, 'offered_nights': 14, 'pct': 21.4, 'band': w == 0 ? 'high' : 'low'}
          ],
          'overview': {'total': 4, 'booked_today': 1, 'upcoming': 2, 'confirmed': 3, 'pending': 1, 'cancelled': 0, 'by_source': {'direct': 2, 'ota': 1, 'manual': 1}},
          'payments': {'booking_value': 12000, 'collected': 8000, 'pending_balance': 4000, 'failed_count': 1, 'failed_amount': 2000, 'online_paid': 2000},
          'inventory': {
            'properties': 1, 'rooms': 1, 'units': 2, 'available': 1, 'booked': 1, 'blocked': 0,
            'by_property': [
              {'id': 1, 'title': 'Pine Cottage', 'units': 2, 'available': 1, 'booked': 1, 'blocked': 0}
            ]
          },
          'alerts': [
            {'kind': 'balance_due', 'count': 1, 'text': '1 arriving guest has a balance to collect'}
          ],
        });
      case ('GET', '/api/expenses/meta'):
        return json({
          'categories': ['Rent', 'Laundry', 'Other'],
          'payment_modes': {'cash': 'Cash', 'upi': 'UPI'},
          'export_max': 5000
        });
      case ('GET', '/api/expenses'):
        return json({
          'items': [
            {
              'id': 3,
              'date': _d(0),
              'property': {'id': 1, 'title': 'Pine Cottage', 'city': 'Manali'},
              'payment_mode': 'upi',
              'payment_mode_label': 'UPI',
              'notes': '',
              'attachments': [],
              'lines': [
                {'index': 0, 'category': 'Rent', 'amount': 30000, 'note': '', 'rule_id': 1, 'skipped': false}
              ],
              'total': 30000,
              'repeats_monthly': true,
              'skipped': false,
              'auto_filed': true,
              'added_by': 'Auto-filed',
              'added_on': '2026-11-01T00:00:00Z',
            }
          ],
          'total': 1,
          'sum': 30000,
          'page': 1,
          'page_size': 25,
          'has_any': true,
        });
      case ('POST', '/api/expenses'):
        return json({'id': 4}, 201);
      case ('GET', '/api/messages'):
        return json({
          'items': [
            {
              'id': 5,
              'guest_name': 'Ravi Kumar',
              'channel': 'airbnb',
              'channel_label': 'Airbnb',
              'property': {'id': 1, 'title': 'Pine Cottage'},
              'booking': {'id': 7, 'code': 'BLB-ABC123', 'status': 'confirmed', 'check_in': _d(1), 'check_out': _d(3)},
              'stage': 'upcoming',
              'last_message': {'body': 'Can we check in early?', 'direction': 'in', 'at': '2026-11-14T10:00:00Z'},
              'last_message_at': '2026-11-14T10:00:00Z',
              'waiting_since': '2026-11-14T10:00:00Z',
              'unread': true,
              'starred': false,
              'priority': false,
              'archived': false,
            }
          ],
          'total': 1,
          'stages': ['upcoming'],
          'channels': {'airbnb': 'Airbnb'},
        });
      case ('GET', '/api/messages/unread-count'):
        return json({'count': 1});
      case ('GET', '/api/messages/quick-replies'):
        return json({'starter': [], 'own': [], 'variables': []});
      case ('POST', '/api/messages/5/state'):
        return json({'read_at': '2026-11-14T10:01:00Z'});
      case ('GET', '/api/messages/5'):
        return json({
          'id': 5,
          'guest_name': 'Ravi Kumar',
          'channel': 'airbnb',
          'channel_label': 'Airbnb',
          'property': {'id': 1, 'title': 'Pine Cottage'},
          'booking': {'id': 7, 'code': 'BLB-ABC123', 'status': 'confirmed', 'check_in': _d(1), 'check_out': _d(3)},
          'stage': 'upcoming',
          'starred': false,
          'priority': false,
          'archived': false,
          'unread': false,
          'messages': [
            {'id': 'a', 'direction': 'in', 'body': 'Can we check in early?', 'at': '2026-11-14T10:00:00Z', 'by': 'Ravi Kumar'}
          ],
          'note': null,
          'scheduled': [],
          'details': {'guest': {'name': 'Ravi Kumar', 'phone': '', 'email': ''}, 'adults': 2, 'children': 0, 'nights': 2, 'total': 8000, 'paid': 3000, 'balance': 5000, 'payout_note': null},
          'property_info': [
            {'label': 'Check-in time', 'value': '1 PM'}
          ],
        });
      case ('POST', '/api/messages/5/messages'):
        return json({'message': {}, 'total': 2}, 201);
      case ('GET', '/api/notifications/unread-count'):
        return json({'count': notificationsRead ? 0 : 1});
      case ('GET', '/api/notifications'):
        return json({
          'items': [
            {
              'id': 9,
              'kind': 'booking_confirmed',
              'kind_label': 'Booking confirmed',
              'title': 'Booking BLB-ABC123 confirmed',
              'body': 'Ravi Kumar · Pine Cottage · Deluxe',
              'booking_id': 7,
              'booking_code': 'BLB-ABC123',
              'data': {},
              'deliveries': [
                {'channel': 'email', 'to': 'ravi@example.com', 'status': 'sent'},
                {'channel': 'owner_email', 'to': 'asha@example.com', 'status': 'failed', 'error': 'SMTP down'},
              ],
              'muted': false,
              'read': notificationsRead,
              'created_at': '2026-11-14T10:00:00Z',
            }
          ],
          'total': 1,
          'kinds': {'booking_confirmed': 'Booking confirmed', 'payment_failed': 'Payment failed'},
        });
      case ('POST', '/api/notifications/9/read'):
      case ('POST', '/api/notifications/read-all'):
        notificationsRead = true;
        return json({'read': true});
      case ('GET', '/api/billing'):
        return json(billing);
      case ('GET', '/api/billing/plans'):
        return json({
          'plans': [
            {'id': 'starter', 'name': 'Starter', 'tagline': 'One homestay', 'unit_price': {'month': 249, 'year': 2490}, 'max_properties': 2, 'max_units': 10, 'features': ['calendar']},
            {'id': 'growth', 'name': 'Growth', 'tagline': 'Teams', 'unit_price': {'month': 349, 'year': 3490}, 'max_properties': null, 'max_units': null, 'features': ['calendar', 'expenses']},
          ],
          'feature_labels': {'calendar': 'Calendar & holds', 'expenses': 'Expenses & profit'},
          'trial_days': 14,
          'grace_days': 7,
          'gst_rate': 0.18,
        });
      case ('GET', '/api/billing/invoices'):
        return json(billing['status'] == 'active'
            ? [
                {'id': 1, 'number': 'BLB-2026-00001', 'issued_on': '2026-11-14', 'total': 1175.28, 'description': 'Starter · 4 unit(s)'}
              ]
            : []);
      case ('POST', '/api/billing/checkout'):
        return json({'id': 3, 'provider': 'test', 'order_id': 'test_order_1', 'amount': 1175.28, 'currency': 'INR', 'key_id': null}, 201);
      case ('POST', '/api/billing/checkout/3/verify'):
        billing = {...billing, 'status': 'active', 'plan': 'starter', 'plan_name': 'Starter', 'units': 4, 'interval': 'month', 'current_period_end': _d(30), 'status_ends': _d(30)};
        return json({'status': 'paid', 'invoice_id': 1});
      case ('GET', '/api/channels/channex/properties'):
        return json([
          {'id': 1, 'title': 'Pine Cottage', 'status': 'activated'}
        ]);
      case ('GET', '/api/channels/channex/catalog/properties'):
        return json({
          'configured': true,
          'property_types': ['cottage', 'villa'],
          'properties': [
            {'id': 1, 'title': 'Pine Cottage', 'status': 'activated', 'currency': 'INR', 'timezone': 'Asia/Kolkata', 'property_type': 'cottage', 'city': 'Lonavala', 'country': 'IN', 'settings': {'min_stay_type': 'both'}, 'photos': 3, 'rooms': 1, 'units': 2, 'connected': true}
          ],
        });
      case ('PUT', '/api/channels/channex/catalog/properties/1'):
        return json({'property': body, 'pushed': true});
      case ('GET', '/api/channels/channex/catalog/room-types'):
        return json({
          'property': {'id': 1, 'title': 'Pine Cottage', 'currency': 'INR', 'connected': true, 'full_sync_at': null},
          'rooms': [
            {'id': 5, 'title': 'Deluxe', 'room_kind': 'room', 'count_of_rooms': 2, 'occ_adults': 2, 'occ_children': 1, 'occ_infants': 0, 'facilities': [], 'photos': [], 'synced': true, 'rate_plans': cmPlans}
          ],
          'meal_types': [
            {'value': 'none', 'label': 'Room only'},
            {'value': 'breakfast', 'label': 'Breakfast'},
          ],
          'cancellation_policies': cmPolicies,
          'tax_sets': [],
        });
      case ('POST', '/api/channels/channex/catalog/room-types'):
        return json({'room': {'id': 6, ...body}, 'pushed': true}, 201);
      case ('POST', '/api/channels/channex/catalog/cancellation-policies'):
        final doc = {'id': 3, 'title': body['title']};
        cmPolicies.add(doc);
        return json({'cancellation_policy': doc}, 201);
      case ('POST', '/api/channels/channex/catalog/rate-plans'):
        cmPlans.add({'id': 8, 'is_primary': false, 'meal_label': 'Room only', 'cancellation_policy': body['cancellation_policy_id'] == null ? null : 'Non-refundable', ...body});
        return json({'rate_plan': cmPlans.last, 'pushed': true}, 201);
      case ('GET', '/api/channels/channex/analytics'):
        return json({
          'from': _d(-89),
          'to': _d(1),
          'totals': {'revenue': 23000, 'net': 20000, 'occupancy': 0.42, 'adr': 5750, 'cancelled': 0, 'bookings': 3, 'cancellation_rate': 0, 'nights': 4, 'commission': 3000},
          'channels': [
            {'channel': 'Airbnb', 'bookings': 3, 'cancelled': 0, 'cancellation_rate': 0, 'nights': 4, 'revenue': 23000, 'commission': 3000, 'net': 20000, 'adr': 5750, 'avg_lead_days': 12, 'avg_stay_nights': 1.3, 'revenue_share': 1}
          ],
          'months': [],
        });
      case ('GET', '/api/channels/channex/dashboard'):
        return json({
          'configured': true,
          'booking_sources': {
            'total': 3,
            'channels': [
              {'channel': 'Airbnb', 'bookings': 2, 'revenue': 16000, 'share': 0.67},
              {'channel': 'Booking.com', 'bookings': 1, 'revenue': 7000, 'share': 0.33},
            ],
          },
          'live_feed': [
            {'kind': 'new_booking', 'title': 'New booking', 'channel': 'Airbnb', 'property': 'Pine Cottage', 'detail': 'Meera Shah', 'at': '2026-11-14T10:00:00Z'}
          ],
        });
      case ('GET', '/api/channels/channex/channels'):
        return json({
          'configured': true,
          'channels': [
            {'id': 'ch1', 'code': 'ABB', 'name': 'Airbnb', 'active': true, 'updated_at': '2026-11-14T10:00:00Z'}
          ],
          'offered': [
            {'code': 'ABB', 'name': 'Airbnb'},
            {'code': 'BDC', 'name': 'Booking.com'},
          ],
        });
      case ('POST', '/api/channels/channex/channels/ch1/deactivate'):
        return json({'ok': true});
      case ('GET', '/api/channels/channex/requests'):
        return json({
          'configured': true,
          'requests': requestAccepted
              ? []
              : [
                  {'id': 21, 'kind': 'reservation_request', 'guest_name': 'Meera Shah', 'check_in': _d(5), 'check_out': _d(7), 'guests': 2, 'amount': 9000, 'currency': 'INR'}
                ],
        });
      case ('POST', '/api/channels/channex/requests/21/resolve'):
        requestAccepted = true;
        return json({'ok': true});
      case ('GET', '/api/channels/channex/bookings'):
        return json({
          'bookings': [
            {
              'id': 31,
              'guest_name': 'Karan Mehta',
              'ota_code': 'HMABC123',
              'code': 'BLB-CHX001',
              'channel': 'Airbnb',
              'check_in': _d(2),
              'check_out': _d(4),
              'room': 'Deluxe',
              'total': 8000,
              'status': 'confirmed',
              'changes': 1,
              'history': [
                {'action': 'new', 'by': 'Airbnb', 'detail': 'Booked', 'at': '2026-11-14T10:00:00Z'}
              ],
            }
          ],
        });
      case ('GET', '/api/channels'):
        return json({
          'connections': channels,
          'exports': [
            {'room_id': 11, 'room': 'Deluxe', 'property': 'Pine Cottage', 'units': 2, 'url': 'http://127.0.0.1:8000/api/ical/tok.ics'}
          ],
          'open_conflicts': 1,
          'channels': {'airbnb': 'Airbnb', 'booking_com': 'Booking.com'},
          'sync_every_minutes': 30,
        });
      case ('GET', '/api/channels/conflicts/list'):
        return json([
          {
            'id': 4,
            'status': conflictResolved ? 'resolved' : 'open',
            'property': 'Pine Cottage',
            'room': 'Deluxe',
            'dates': [_d(3)],
            'channel_label': 'Airbnb',
            'booking': {'id': 8, 'code': 'BLB-AIR001', 'guest': 'Airbnb guest', 'check_in': _d(3), 'check_out': _d(4), 'status': 'confirmed'},
            'overlapping': [
              {'id': 7, 'code': 'BLB-ABC123', 'source': 'phone', 'guest': 'Ravi Kumar', 'check_in': _d(1), 'check_out': _d(4)}
            ],
            'resolution': conflictResolved ? 'Moved guest' : null,
            'resolved_by': conflictResolved ? 'Asha Rao' : null,
          }
        ]);
      case ('POST', '/api/channels'):
        channels = [
          {
            'id': 2,
            'name': 'Airbnb · Deluxe',
            'channel': 'airbnb',
            'channel_label': 'Airbnb',
            'room_id': 11,
            'room': 'Deluxe',
            'property': 'Pine Cottage',
            'url_masked': 'www.airbnb.com/…12.ics',
            'status': 'active',
            'last_sync_at': '2026-11-14T10:00:00Z',
            'last_success_at': '2026-11-14T10:00:00Z',
            'last_error': null,
            'next_sync_at': null,
          }
        ];
        return json({...channels.first, 'first_sync': {'ok': true, 'added': 2, 'skipped_echo': 1, 'conflicts': 0}}, 201);
      case ('POST', '/api/channels/conflicts/4/resolve'):
        conflictResolved = true;
        return json({'status': 'resolved'});
      case ('GET', '/api/settings'):
        return json({
          'organization': {'name': 'Asha Stays', 'contact_email': '', 'address_parts': {'country': 'India'}},
          'preferences': {'check_in_time': '13:00', 'check_out_time': '11:00', 'cancellation_policy': 'flexible', 'tax_percent': 0, 'prices_include_tax': true, 'default_advance_percent': 0},
          'notifications': {'guest_email': true, 'guest_sms': true, 'owner_email': true, 'events': {'booking_confirmed': true}},
          'notification_kinds': {'booking_confirmed': 'Booking confirmed'},
          'payment_gateway': {'provider': 'none', 'providers': {'razorpay': 'Razorpay', 'test': 'Test mode (no real money)'}, 'key_id': null, 'key_secret_masked': null, 'has_webhook_secret': false, 'webhook_url': 'http://127.0.0.1:8000/api/public/payments/razorpay/1'},
        });
      case ('PATCH', '/api/settings/organization'):
      case ('PUT', '/api/settings/payment-gateway'):
        return json({});
      case ('GET', '/api/bookings/guests/list'):
        return json({
          'items': [
            {'key': 'p:9811111111', 'name': 'Ravi Kumar', 'phone': '+91 98111 11111', 'email': '', 'bookings': 2, 'stays': 2, 'nights': 4, 'spent': 11000, 'sources': ['Phone'], 'repeat': true, 'last_stay': _d(1), 'first_booked': '2026-10-01'}
          ],
          'total': 1,
          'page': 1,
          'page_size': 25,
        });
      case ('GET', '/api/public/stays/pine-cottage'):
        return json({
          'slug': 'pine-cottage',
          'title': 'Pine Cottage',
          'description': 'A quiet cottage in the pines.',
          'property_type': 'Cottage',
          'location': 'Manali, Himachal Pradesh',
          'photos': [],
          'amenities': ['wifi'],
          'check_in_time': '13:00',
          'check_out_time': '11:00',
          'house_rules': {'smokingAllowed': false},
          'cancellation_policy': 'flexible',
          'advance_percent': 25,
          'rooms': [
            {'id': 11, 'name': 'Deluxe', 'max_guests': 3, 'price_from': 4000}
          ],
          'booking_mode': 'instant',
          'payment_provider': 'test',
        });
      case ('POST', '/api/public/stays/pine-cottage/quote'):
        return json({
          'rooms': [
            {'room_id': 11, 'available': true, 'nights': 2, 'stay': 8000, 'extra_guest_charge': 0, 'total': 8000}
          ],
          'advance_percent': 25,
        });
      case ('POST', '/api/public/stays/pine-cottage/book'):
        return json({
          'booking': guestBooking('held'),
          'token': 'tok123',
          'payment': {'attempt_id': 5, 'provider': 'test', 'order_id': 'test_order_9', 'amount': 2000, 'currency': 'INR', 'key_id': null},
        }, 201);
      case ('POST', '/api/public/payments/5/verify'):
        return json({'payment_status': 'paid', 'message': 'Payment received — your booking is confirmed.', 'booking': guestBooking('confirmed')});
    }
    return json({'detail': 'not found'}, 404);
  });
}

Map<String, dynamic> guestBooking(String status) => {
      'code': 'BLB-WEB001',
      'status': status,
      'property': 'Pine Cottage',
      'room': 'Deluxe',
      'check_in': _d(3),
      'check_out': _d(5),
      'guest_name': 'Meera Shah',
      'adults': 2,
      'children': 0,
      'total': 8000,
      'paid': status == 'confirmed' ? 2000 : 0,
      'balance': status == 'confirmed' ? 6000 : 8000,
      'amount_due_now': 2000,
      'hold_expires_at': status == 'held' ? DateTime.now().toUtc().add(const Duration(minutes: 15)).toIso8601String() : null,
    };

Future<FakeHostApi> pumpSection(WidgetTester tester, String section) async {
  GoogleFonts.config.allowRuntimeFetching = false;
  SharedPreferences.setMockInitialValues({'bleiben_token': 'tok', 'bleiben_active_org': 1});
  tester.view.physicalSize = const Size(1500, 1000);
  tester.view.devicePixelRatio = 1;
  addTearDown(tester.view.reset);
  final fake = FakeHostApi();
  final session = SessionStore();
  await session.load();
  final api = ApiClient(session: session, httpClient: fake.client);
  final auth = AuthController(api: api, session: session);
  await auth.loadProfile();
  await tester.pumpWidget(MaterialApp(home: HostControlCenterScreen(auth: auth, api: api, initialSection: section)));
  await tester.pumpAndSettle();
  return fake;
}

void main() {
  testWidgets('calendar: grid shows prices, blocks and booking bars; a selection can be blocked', (tester) async {
    final fake = await pumpSection(tester, 'calendar');
    expect(find.text('Deluxe'), findsWidgets);
    expect(find.text('Blocked'), findsWidgets);
    expect(find.textContaining('Ravi Kumar'), findsOneWidget);
    expect(find.text('₹5,000'), findsOneWidget);

    // A free day opens the day sidebar; Change dates extends it to a range.
    await tester.tap(find.byKey(Key('cell-11-${_d(8)}')));
    await tester.pumpAndSettle();
    expect(find.textContaining('1 day'), findsOneWidget);
    await tester.tap(find.byKey(const Key('change-dates')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(Key('cal-day-${_d(8)}')));
    await tester.tap(find.byKey(Key('cal-day-${_d(9)}')));
    await tester.tap(find.byKey(const Key('picker-apply')));
    await tester.pumpAndSettle();
    expect(find.textContaining('2 days'), findsOneWidget);
    await tester.tap(find.byKey(const Key('block-dates')));
    await tester.pumpAndSettle();
    final sent = fake.bodies['POST /api/calendar/blocks']!;
    expect(sent['room_ids'], [11]);
    expect(sent['from'], _d(8));
    expect(sent['to'], _d(9));
    expect(sent['reason'], 'Maintenance');
  });

  testWidgets('reservations: tabs with counts, row opens detail, cancel needs a reason', (tester) async {
    final fake = await pumpSection(tester, 'reservations');
    expect(find.text('Upcoming (1)'), findsOneWidget);
    expect(find.text('BLB-ABC123'), findsOneWidget);
    expect(find.text('Part paid'), findsOneWidget);

    await tester.tap(find.text('BLB-ABC123'));
    await tester.pumpAndSettle();
    expect(find.text('Ravi Kumar · BLB-ABC123'), findsOneWidget);
    expect(find.text('Record payment'), findsOneWidget);

    await tester.tap(find.byKey(const Key('cancel-booking')));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('reason-field')), 'Guest changed plans');
    await tester.tap(find.byKey(const Key('reason-confirm')));
    await tester.pumpAndSettle();
    expect(fake.bodies['POST /api/bookings/7/cancel']!['reason'], 'Guest changed plans');
    expect(find.text('Cancelled'), findsWidgets);
  });

  testWidgets('dashboard: KPIs with comparison, today column, sources, money, alerts', (tester) async {
    await pumpSection(tester, 'dashboard');
    expect(find.textContaining('Asha'), findsWidgets);
    expect(find.text('₹12,000'), findsWidgets);
    expect(find.text('↑34.4%'), findsOneWidget);
    expect(find.text('15 of 60 nights'), findsOneWidget);
    expect(find.text('66.7% margin'), findsOneWidget);
    expect(find.text('1 arriving guest has a balance to collect'), findsOneWidget);
    expect(find.text("Today's check-ins"), findsOneWidget);
    expect(find.text('₹1,350 saved in commission'), findsOneWidget);
    expect(find.text('Where money goes'), findsOneWidget);
    expect(find.text('Occupancy outlook'), findsNothing); // removed (bug sheet)
    expect(find.byKey(const Key('sources-donut')), findsOneWidget);
  });

  testWidgets('dashboard lays out at laptop width (cards side by side)', (tester) async {
    await pumpSection(tester, 'dashboard');
    tester.view.physicalSize = const Size(1280, 800);
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byKey(const Key('sources')), findsOneWidget);
    expect(find.byKey(const Key('monthly')), findsOneWidget);
  });

  // Layout errors (overflow, missing constraints) fail the test, so this covers phone → desktop.
  for (final section in ['dashboard', 'calendar', 'reservations', 'expenses', 'settings', 'billing', 'channels', 'inbox', 'properties']) {
    testWidgets('$section lays out cleanly from phone to desktop', (tester) async {
      await pumpSection(tester, section);
      for (final size in const [Size(375, 812), Size(768, 1024), Size(1024, 768), Size(1280, 800), Size(1920, 1080)]) {
        tester.view.physicalSize = size;
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull, reason: '$section at ${size.width.toInt()}px');
      }
    });
  }

  testWidgets('expenses: list shows repeat badges; adding an entry posts its lines', (tester) async {
    final fake = await pumpSection(tester, 'expenses');
    expect(find.text('Repeats monthly'), findsOneWidget);
    expect(find.text('Auto-filed'), findsOneWidget);
    expect(find.text('1 entry · ₹30,000'), findsOneWidget);

    await tester.tap(find.byKey(const Key('add-expense')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('line-category-0')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Laundry').last);
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('line-amount-0')), '1200');
    await tester.tap(find.byKey(const Key('save-expense')));
    await tester.pumpAndSettle();
    final sent = fake.bodies['POST /api/expenses']!;
    expect(sent['property_id'], 1);
    expect((sent['lines'] as List).single, {'category': 'Laundry', 'amount': 1200.0, 'note': ''});
  });

  testWidgets('messages: unread badge, open a conversation, reply', (tester) async {
    final fake = await pumpSection(tester, 'inbox');
    expect(find.text('2'), findsWidgets); // badge: 1 notification + 1 conversation
    await tester.tap(find.text('Guest messages'));
    await tester.pumpAndSettle();
    expect(find.text('Ravi Kumar'), findsWidgets);

    await tester.tap(find.byKey(const Key('thread-5')));
    await tester.pumpAndSettle();
    expect(find.text('Can we check in early?'), findsWidgets);
    expect(find.text('Team note'), findsOneWidget);
    expect(find.text('Your payout ₹8,000 before taxes'), findsOneWidget);

    await tester.enterText(find.byKey(const Key('composer')), 'Hi {guest_first_name}, yes!');
    await tester.tap(find.byKey(const Key('send-message')));
    await tester.pumpAndSettle();
    expect(fake.bodies['POST /api/messages/5/messages'], {'body': 'Hi {guest_first_name}, yes!', 'direction': 'out'});
    expect(fake.requests.where((r) => r == 'POST http://127.0.0.1:8000/api/messages/5/state' || r.endsWith('/api/messages/5/state')), isNotEmpty);
  });
}


