import 'dart:convert';
import 'package:http/http.dart' as http;
import '../domain/models/store_item.dart';

class AuthSessionResult {
  final bool success;
  final String? userName;
  final String? userRole;
  final String? cadenaNombre;
  final String? error;

  const AuthSessionResult({
    required this.success,
    this.userName,
    this.userRole,
    this.cadenaNombre,
    this.error,
  });
}

class StoreActionResult {
  final bool success;
  final bool requiresAuth;
  final String? message;

  const StoreActionResult({
    required this.success,
    this.requiresAuth = false,
    this.message,
  });
}

class InventoryApiService {
  // Configurable vía --dart-define=API_URL=...; apunta por defecto a la API Cloud en producción
  static const String _defaultApiUrl = String.fromEnvironment(
    'API_URL',
    defaultValue: 'https://sportstock-backend.onrender.com/api/v1',
  );

  // Timeout tolerante al arranque en frío (cold start) de Render Free Tier
  static const Duration requestTimeout = Duration(seconds: 18);

  final String baseUrl;
  String? _authToken;
  String _userName = 'Encargado de Tienda';
  String _userRole = 'ENCARGADO_TIENDA';
  String _cadenaNombre = 'Marathon Sports Chile';
  bool _lastFetchWasOffline = false;

  InventoryApiService({String? baseUrl, String? initialToken})
      : baseUrl = baseUrl ?? _defaultApiUrl,
        _authToken = initialToken;

  bool get isAuthenticated => _authToken != null && _authToken!.isNotEmpty;
  bool get lastFetchWasOffline => _lastFetchWasOffline;
  String get userName => _userName;
  String get userRole => _userRole;
  String get cadenaNombre => _cadenaNombre;

  Map<String, String> buildHeaders({bool includeJson = true}) {
    final headers = <String, String>{};
    if (includeJson) {
      headers['Content-Type'] = 'application/json';
    }
    if (_authToken != null && _authToken!.isNotEmpty) {
      headers['Authorization'] = 'Bearer $_authToken';
    }
    return headers;
  }

  void clearSession() {
    _authToken = null;
  }

  /// Autentica contra POST /api/v1/auth/login y guarda el JWT HS256 en memoria de sesión
  Future<AuthSessionResult> authenticate({
    required String email,
    required String password,
  }) async {
    try {
      final uri = Uri.parse('$baseUrl/auth/login');
      final response = await http
          .post(
            uri,
            headers: const {'Content-Type': 'application/json'},
            body: json.encode({
              'email': email.trim().toLowerCase(),
              'password': password,
            }),
          )
          .timeout(requestTimeout);

      final data = json.decode(response.body) as Map<String, dynamic>;
      if (response.statusCode == 200 && data['success'] == true && data['token'] is String) {
        _authToken = data['token'] as String;
        final user = data['user'] as Map<String, dynamic>?;
        if (user != null) {
          _userName = (user['nombre'] ?? _userName).toString();
          _userRole = (user['rol'] ?? _userRole).toString();
          _cadenaNombre = (user['cadena_nombre'] ?? _cadenaNombre).toString();
        }
        return AuthSessionResult(
          success: true,
          userName: _userName,
          userRole: _userRole,
          cadenaNombre: _cadenaNombre,
        );
      }

      return AuthSessionResult(
        success: false,
        error: (data['detail'] ?? data['error'] ?? 'Credenciales inválidas').toString(),
      );
    } catch (_) {
      return const AuthSessionResult(
        success: false,
        error: 'No fue posible conectar con el servidor de autenticación.',
      );
    }
  }

  /// Consulta el inventario de tienda en vivo desde el backend de SportStockAI
  Future<List<StoreItem>> fetchStoreInventory({String? sucursalId}) async {
    try {
      final uri = Uri.parse('$baseUrl/tienda/inventario').replace(
        queryParameters: sucursalId != null ? {'sucursal_id': sucursalId} : null,
      );

      final response = await http
          .get(uri, headers: buildHeaders(includeJson: false))
          .timeout(requestTimeout);

      if (response.statusCode == 200) {
        final data = json.decode(response.body);
        if (data['success'] == true && data['data'] is List) {
          _lastFetchWasOffline = false;
          return (data['data'] as List)
              .map((item) => StoreItem.fromJson(item as Map<String, dynamic>))
              .toList();
        }
      }
    } catch (_) {
      // Si la red no está disponible, utiliza almacenamiento de contingencia
    }

    _lastFetchWasOffline = true;
    return _fallbackItems();
  }

  /// Registra una venta desde la tienda física (requiere Bearer JWT válido)
  Future<StoreActionResult> recordStoreSale(
    String sku,
    int units, {
    String? sucursalId,
  }) async {
    try {
      final uri = Uri.parse('$baseUrl/tienda/venta');
      final response = await http
          .post(
            uri,
            headers: buildHeaders(),
            body: json.encode({
              'sku_codigo': sku,
              'unidades': units,
              if (sucursalId != null) 'sucursal_id': sucursalId,
            }),
          )
          .timeout(requestTimeout);

      if (response.statusCode == 200) {
        return const StoreActionResult(success: true);
      }
      if (response.statusCode == 401 || response.statusCode == 403) {
        return const StoreActionResult(
          success: false,
          requiresAuth: true,
          message: 'Inicie sesión con perfil de tienda o gerencia para registrar ventas.',
        );
      }
      return StoreActionResult(
        success: false,
        message: 'No se pudo registrar la venta (HTTP ${response.statusCode}).',
      );
    } catch (_) {
      return const StoreActionResult(
        success: false,
        message: 'Sin conexión al servidor; cambio retenido localmente.',
      );
    }
  }

  /// Ajusta el conteo físico en góndola vía PATCH /api/v1/tienda/inventario/:sku
  Future<StoreActionResult> adjustStoreCount(
    String sku,
    int stockActual, {
    String? sucursalId,
    String? responsable,
  }) async {
    try {
      final uri = Uri.parse('$baseUrl/tienda/inventario/${Uri.encodeComponent(sku)}');
      final response = await http
          .patch(
            uri,
            headers: buildHeaders(),
            body: json.encode({
              'stock_actual': stockActual,
              if (sucursalId != null) 'sucursal_id': sucursalId,
              'responsable': responsable ?? _userName,
            }),
          )
          .timeout(requestTimeout);

      if (response.statusCode == 200) {
        return const StoreActionResult(success: true);
      }
      if (response.statusCode == 401 || response.statusCode == 403) {
        return const StoreActionResult(
          success: false,
          requiresAuth: true,
          message: 'Inicie sesión para confirmar el conteo físico en el servidor.',
        );
      }
      return StoreActionResult(
        success: false,
        message: 'Error al confirmar conteo (HTTP ${response.statusCode}).',
      );
    } catch (_) {
      return const StoreActionResult(
        success: false,
        message: 'Sin conexión al servidor; conteo guardado localmente.',
      );
    }
  }

  /// Catálogo local de contingencia en caso de desconexión
  List<StoreItem> _fallbackItems() {
    return [
      StoreItem(
        sku: 'RUN-001',
        title: 'Nike Vaporfly 3',
        variant: 'RUNNING · Reposición 2d',
        stockActual: 3,
        stockMinimo: 8,
        etaReposicion: 'En 2 días hábiles',
        level: AlertLevel.critical,
      ),
      StoreItem(
        sku: 'RUN-008',
        title: 'Cortaviento Trail Shield',
        variant: 'RUNNING · Reposición 2d',
        stockActual: 6,
        stockMinimo: 12,
        etaReposicion: 'En 2 días hábiles',
        level: AlertLevel.critical,
      ),
      StoreItem(
        sku: 'FUT-023',
        title: 'Balón Torneo Pro Match N°5',
        variant: 'FUTBOL · Reposición 3d',
        stockActual: 12,
        stockMinimo: 18,
        etaReposicion: 'En 3 días hábiles',
        level: AlertLevel.warning,
      ),
      StoreItem(
        sku: 'FIT-012',
        title: 'Polera Compresión Dry-Fit',
        variant: 'FITNESS · Reposición 4d',
        stockActual: 18,
        stockMinimo: 20,
        etaReposicion: 'En 4 días hábiles',
        level: AlertLevel.warning,
      ),
      StoreItem(
        sku: 'FUT-104',
        title: 'Camiseta Local Oficial 2026',
        variant: 'FUTBOL · Reposición 3d',
        stockActual: 45,
        stockMinimo: 20,
        etaReposicion: 'En 3 días hábiles',
        level: AlertLevel.optimal,
      ),
      StoreItem(
        sku: 'RN-013',
        title: 'Mochila Técnica Trail Running 30 L',
        variant: 'RUNNING · Excedente en bodega',
        stockActual: 54,
        stockMinimo: 10,
        etaReposicion: 'Sobrestock (sin pedido)',
        level: AlertLevel.overstock,
      ),
    ];
  }
}
