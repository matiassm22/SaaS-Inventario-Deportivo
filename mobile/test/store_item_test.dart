import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sportstock_mobile/features/inventory/data/inventory_api_service.dart';
import 'package:sportstock_mobile/features/inventory/domain/models/store_item.dart';

void main() {
  group('StoreItem - Modelo de Dominio de Tienda', () {
    test('Debe deserializar correctamente un item con estado crítico y sucursal', () {
      final Map<String, dynamic> jsonMap = <String, dynamic>{
        'sku': 'RUN-001',
        'sucursalCodigo': 'SUC-01',
        'sucursalNombre': 'Sucursal Costanera Center',
        'title': 'Nike Vaporfly 3',
        'variant': 'RUNNING · Reposición 2d',
        'stockActual': 3,
        'stockMinimo': 8,
        'etaReposicion': 'En 2 días hábiles',
        'level': 'critical',
      };

      final item = StoreItem.fromJson(jsonMap);

      expect(item.sku, 'RUN-001');
      expect(item.sucursalCodigo, 'SUC-01');
      expect(item.sucursalNombre, 'Sucursal Costanera Center');
      expect(item.compositeKey, 'SUC-01:RUN-001');
      expect(item.stockActual, 3);
      expect(item.stockMinimo, 8);
      expect(item.level, AlertLevel.critical);
      expect(item.isCounted, false);
    });

    test('Debe tolerar campos con tipos inesperados o nulos sin lanzar TypeError', () {
      final Map<String, dynamic> malformed = <String, dynamic>{
        'sku': 12345,
        'title': null,
        'stockActual': '-7',
        'stockMinimo': '12',
        'level': 'sobrestock',
      };

      final item = StoreItem.fromJson(malformed);

      expect(item.sku, '12345');
      expect(item.title, '');
      expect(item.stockActual, 0);
      expect(item.stockMinimo, 12);
      expect(item.level, AlertLevel.overstock);
    });

    test('Debe serializar de vuelta a Map JSON preservando atributos', () {
      final item = StoreItem(
        sku: 'FIT-012',
        sucursalCodigo: 'SUC-02',
        sucursalNombre: 'Sucursal Parque Arauco',
        title: 'Polera Dry-Fit',
        variant: 'FITNESS',
        stockActual: 18,
        stockMinimo: 20,
        etaReposicion: 'En 4 días',
        level: AlertLevel.warning,
        isCounted: true,
      );

      final map = item.toJson();
      expect(map['sku'], 'FIT-012');
      expect(map['sucursalCodigo'], 'SUC-02');
      expect(map['stockActual'], 18);
      expect(map['isCounted'], true);
      expect(map['level'], 'warning');
    });
  });

  group('InventoryApiService - HTTP, Autenticación y Errores Explícitos', () {
    test('Autentica correctamente y guarda perfil y sucursal asignada', () async {
      final mockClient = MockClient((http.Request request) async {
        expect(request.url.path.endsWith('/auth/login'), true);
        return http.Response(
          json.encode(<String, Object>{
            'success': true,
            'token': 'jwt.valid.token',
            'user': <String, Object>{
              'nombre': 'Encargado de Tienda (Costanera Center)',
              'rol': 'ENCARGADO_TIENDA',
              'cadena_nombre': 'Marathon Sports Chile',
              'sucursal_id': 'SUC-01',
            },
          }),
          200,
        );
      });

      final service = InventoryApiService(baseUrl: 'https://api.test/api/v1', client: mockClient);
      final res = await service.authenticate(email: 'tienda@marathonsports.cl', password: 'Password123!');

      expect(res.success, true);
      expect(service.isAuthenticated, true);
      expect(service.sucursalId, 'SUC-01');
      expect(service.userInitials, 'ED');
      expect(service.buildHeaders()['Authorization'], 'Bearer jwt.valid.token');
    });

    test('Rechaza credenciales inválidas con 401 sin marcar sesión autenticada', () async {
      final mockClient = MockClient((http.Request request) async {
        return http.Response(
          json.encode(<String, Object>{'detail': 'Credenciales incorrectas'}),
          401,
        );
      });

      final service = InventoryApiService(baseUrl: 'https://api.test/api/v1', client: mockClient);
      final res = await service.authenticate(email: 'x@test.cl', password: 'wrong');

      expect(res.success, false);
      expect(service.isAuthenticated, false);
      expect(res.error, 'Credenciales incorrectas');
    });

    test('Devuelve error explícito en HTTP 500 y 401 sin sobreescribir con datos falsos', () async {
      final serverErrClient = MockClient((http.Request request) async {
        return http.Response(json.encode(<String, Object>{'detail': 'Error temporal'}), 500);
      });
      final s1 = InventoryApiService(baseUrl: 'https://api.test/api/v1', client: serverErrClient);
      final r500 = await s1.fetchStoreInventory();
      expect(r500.status, InventoryFetchStatus.serverError);
      expect(r500.items, isEmpty);

      final unauthClient = MockClient((http.Request request) async {
        return http.Response(json.encode(<String, Object>{'detail': 'Token expirado'}), 401);
      });
      final s2 = InventoryApiService(
        baseUrl: 'https://api.test/api/v1',
        initialToken: 'expired.jwt.token',
        client: unauthClient,
      );
      final r401 = await s2.fetchStoreInventory();
      expect(r401.status, InventoryFetchStatus.unauthorized);
      expect(s2.isAuthenticated, false);
    });

    test('Envía sucursal_id en ventas y ajustes de conteo físico', () async {
      Map<String, dynamic>? lastSaleBody;
      Map<String, dynamic>? lastAdjustBody;

      final mockClient = MockClient((http.Request request) async {
        final Object? rawBody = json.decode(request.body);
        final Map<String, dynamic> decoded = rawBody as Map<String, dynamic>;
        if (request.method == 'POST' && request.url.path.endsWith('/tienda/venta')) {
          lastSaleBody = decoded;
          return http.Response(
            json.encode(<String, Object>{
              'success': true,
              'data': <String, Object>{'stock_actual': 2},
            }),
            200,
          );
        }
        if (request.method == 'PATCH' && request.url.path.contains('/tienda/inventario/RUN-001')) {
          lastAdjustBody = decoded;
          return http.Response(json.encode(<String, Object>{'success': true}), 200);
        }
        return http.Response('Not Found', 404);
      });

      final service = InventoryApiService(
        baseUrl: 'https://api.test/api/v1',
        initialToken: 'jwt.ok.token',
        client: mockClient,
      );

      final saleRes = await service.recordStoreSale('RUN-001', 1, sucursalId: 'SUC-01');
      expect(saleRes.success, true);
      expect(saleRes.updatedStock, 2);
      expect(lastSaleBody?['sucursal_id'], 'SUC-01');

      final adjRes = await service.adjustStoreCount('RUN-001', 5, sucursalId: 'SUC-01');
      expect(adjRes.success, true);
      expect(lastAdjustBody?['sucursal_id'], 'SUC-01');
      expect(lastAdjustBody?['stock_actual'], 5);

      service.clearSession();
      expect(service.isAuthenticated, false);
      expect(service.buildHeaders().containsKey('Authorization'), false);
    });
  });
}
