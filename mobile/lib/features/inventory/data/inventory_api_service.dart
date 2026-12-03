import 'dart:convert';
import 'package:http/http.dart' as http;
import '../domain/models/store_item.dart';

enum InventoryFetchStatus {
  ok,
  unauthorized,
  serverError,
  networkError,
  invalidPayload,
}

class StoreFetchResult {
  final InventoryFetchStatus status;
  final List<StoreItem> items;
  final String? error;

  const StoreFetchResult({
    required this.status,
    required this.items,
    this.error,
  });

  bool get isSuccess => status == InventoryFetchStatus.ok;
  bool get isUnauthorized => status == InventoryFetchStatus.unauthorized;
}

class AuthSessionResult {
  final bool success;
  final String? userName;
  final String? userRole;
  final String? cadenaNombre;
  final String? sucursalId;
  final String? error;

  const AuthSessionResult({
    required this.success,
    this.userName,
    this.userRole,
    this.cadenaNombre,
    this.sucursalId,
    this.error,
  });
}

class StoreActionResult {
  final bool success;
  final bool requiresAuth;
  final int? updatedStock;
  final String? message;

  const StoreActionResult({
    required this.success,
    this.requiresAuth = false,
    this.updatedStock,
    this.message,
  });
}

class InventoryApiService {
  static const String _defaultApiUrl = String.fromEnvironment(
    'API_URL',
    defaultValue: 'https://sportstock-backend.onrender.com/api/v1',
  );

  // Timeout tolerante al arranque en frío (cold start) de Render Free Tier
  static const Duration requestTimeout = Duration(seconds: 25);

  final String baseUrl;
  final http.Client _client;
  final bool _ownsClient;

  String? _authToken;
  String _userName = 'Modo consulta';
  String _userRole = 'INVITADO';
  String _cadenaNombre = 'SportStockAI';
  String? _sucursalId;

  InventoryApiService({
    String? baseUrl,
    String? initialToken,
    http.Client? client,
  })  : baseUrl = baseUrl ?? _defaultApiUrl,
        _authToken = initialToken,
        _client = client ?? http.Client(),
        _ownsClient = client == null;

  bool get isAuthenticated => _authToken != null && _authToken!.isNotEmpty;
  String get userName => _userName;
  String get userRole => _userRole;
  String get cadenaNombre => _cadenaNombre;
  String? get sucursalId => _sucursalId;

  String get userInitials {
    if (!isAuthenticated) return 'IN';
    final parts = _userName
        .trim()
        .split(RegExp(r'\s+'))
        .where((p) => p.isNotEmpty)
        .toList();
    if (parts.isEmpty) return 'US';
    final raw = parts.map((p) => p[0]).join().toUpperCase();
    return raw.length >= 2 ? raw.substring(0, 2) : raw;
  }

  void dispose() {
    if (_ownsClient) {
      _client.close();
    }
  }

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
    _userName = 'Modo consulta';
    _userRole = 'INVITADO';
    _cadenaNombre = 'SportStockAI';
    _sucursalId = null;
  }

  Map<String, dynamic>? _decodeJsonMap(String body) {
    try {
      final Object? decoded = json.decode(body);
      if (decoded is Map<String, dynamic>) {
        return decoded;
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  String _extractErrorMessage(Map<String, dynamic>? data, String fallback) {
    final Object? detail = data?['detail'] ?? data?['error'];
    if (detail is String && detail.isNotEmpty) {
      return detail;
    }
    if (detail != null) {
      return detail.toString();
    }
    return fallback;
  }

  void _applyUserMap(Map<String, dynamic> user) {
    final Object? name = user['nombre'];
    final Object? role = user['rol'];
    final Object? chain = user['cadena_nombre'];
    final Object? branch = user['sucursal_id'];

    if (name is String && name.isNotEmpty) _userName = name;
    if (role is String && role.isNotEmpty) _userRole = role;
    if (chain is String && chain.isNotEmpty) _cadenaNombre = chain;
    if (branch is String && branch.isNotEmpty) {
      _sucursalId = branch;
    } else {
      _sucursalId = null;
    }
  }

  /// Autentica contra POST /api/v1/auth/login y guarda el JWT HS256 en memoria de sesión
  Future<AuthSessionResult> authenticate({
    required String email,
    required String password,
  }) async {
    try {
      final uri = Uri.parse('$baseUrl/auth/login');
      final response = await _client
          .post(
            uri,
            headers: const <String, String>{'Content-Type': 'application/json'},
            body: json.encode(<String, String>{
              'email': email.trim().toLowerCase(),
              'password': password,
            }),
          )
          .timeout(requestTimeout);

      final data = _decodeJsonMap(response.body);
      if (data == null) {
        return const AuthSessionResult(
          success: false,
          error: 'El servidor devolvió una respuesta inválida.',
        );
      }

      final Object? token = data['token'];
      if (response.statusCode == 200 && data['success'] == true && token is String) {
        _authToken = token;
        final Object? userObj = data['user'];
        if (userObj is Map<String, dynamic>) {
          _applyUserMap(userObj);
        }
        return AuthSessionResult(
          success: true,
          userName: _userName,
          userRole: _userRole,
          cadenaNombre: _cadenaNombre,
          sucursalId: _sucursalId,
        );
      }

      return AuthSessionResult(
        success: false,
        error: _extractErrorMessage(data, 'Credenciales inválidas.'),
      );
    } catch (_) {
      return const AuthSessionResult(
        success: false,
        error: 'No fue posible conectar con el servidor de autenticación.',
      );
    }
  }

  /// Refresca el perfil del usuario autenticado desde GET /api/v1/auth/me
  Future<bool> fetchProfile() async {
    if (!isAuthenticated) return false;
    try {
      final uri = Uri.parse('$baseUrl/auth/me');
      final response = await _client
          .get(uri, headers: buildHeaders(includeJson: false))
          .timeout(requestTimeout);
      if (response.statusCode == 401) {
        clearSession();
        return false;
      }
      final data = _decodeJsonMap(response.body);
      final Object? userObj = data?['user'];
      if (response.statusCode == 200 && userObj is Map<String, dynamic>) {
        _applyUserMap(userObj);
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  /// Consulta el inventario de tienda en vivo desde el backend de SportStockAI sin ocultar errores
  Future<StoreFetchResult> fetchStoreInventory({String? sucursalId}) async {
    final effectiveBranch = sucursalId ?? _sucursalId;
    try {
      final uri = Uri.parse('$baseUrl/tienda/inventario').replace(
        queryParameters: effectiveBranch != null && effectiveBranch.isNotEmpty
            ? <String, String>{'sucursal_id': effectiveBranch}
            : null,
      );

      final response = await _client
          .get(uri, headers: buildHeaders(includeJson: false))
          .timeout(requestTimeout);

      if (response.statusCode == 401) {
        clearSession();
        return const StoreFetchResult(
          status: InventoryFetchStatus.unauthorized,
          items: <StoreItem>[],
          error: 'Tu sesión expiró o el token no es válido. Inicia sesión nuevamente.',
        );
      }

      if (response.statusCode != 200) {
        final data = _decodeJsonMap(response.body);
        return StoreFetchResult(
          status: InventoryFetchStatus.serverError,
          items: const <StoreItem>[],
          error: _extractErrorMessage(data, 'Error del servidor (HTTP ${response.statusCode}).'),
        );
      }

      final data = _decodeJsonMap(response.body);
      final Object? rawItems = data?['data'];
      if (data == null || data['success'] != true || rawItems is! List<dynamic>) {
        return const StoreFetchResult(
          status: InventoryFetchStatus.invalidPayload,
          items: <StoreItem>[],
          error: 'Respuesta de inventario inválida desde el servidor.',
        );
      }

      final parsedItems = <StoreItem>[];
      for (final Object? raw in rawItems) {
        if (raw is Map<String, dynamic>) {
          parsedItems.add(StoreItem.fromJson(raw));
        }
      }

      return StoreFetchResult(
        status: InventoryFetchStatus.ok,
        items: parsedItems,
      );
    } catch (_) {
      return const StoreFetchResult(
        status: InventoryFetchStatus.networkError,
        items: <StoreItem>[],
        error: 'No hay conexión con el servidor API. Verifica tu red e intenta nuevamente.',
      );
    }
  }

  /// Registra una venta desde la tienda física (requiere Bearer JWT válido)
  Future<StoreActionResult> recordStoreSale(
    String sku,
    int units, {
    String? sucursalId,
  }) async {
    final effectiveBranch = sucursalId ?? _sucursalId;
    try {
      final uri = Uri.parse('$baseUrl/tienda/venta');
      final payload = <String, Object>{
        'sku_codigo': sku,
        'unidades': units,
        if (effectiveBranch != null && effectiveBranch.isNotEmpty) 'sucursal_id': effectiveBranch,
      };
      final response = await _client
          .post(
            uri,
            headers: buildHeaders(),
            body: json.encode(payload),
          )
          .timeout(requestTimeout);

      final data = _decodeJsonMap(response.body);
      if (response.statusCode == 200) {
        final Object? itemData = data?['data'];
        int? newStock;
        if (itemData is Map<String, dynamic>) {
          final Object? rawStock = itemData['stock_actual'];
          if (rawStock is num) {
            newStock = rawStock.toInt();
          }
        }
        return StoreActionResult(success: true, updatedStock: newStock);
      }
      if (response.statusCode == 401) {
        clearSession();
        return const StoreActionResult(
          success: false,
          requiresAuth: true,
          message: 'Sesión expirada. Inicia sesión para registrar ventas.',
        );
      }
      if (response.statusCode == 403) {
        return StoreActionResult(
          success: false,
          requiresAuth: true,
          message: _extractErrorMessage(
            data,
            'Permisos insuficientes para registrar ventas en esta sucursal.',
          ),
        );
      }
      return StoreActionResult(
        success: false,
        message: _extractErrorMessage(data, 'No se pudo registrar la venta (HTTP ${response.statusCode}).'),
      );
    } catch (_) {
      return const StoreActionResult(
        success: false,
        message: 'Sin conexión al servidor. La venta no fue guardada.',
      );
    }
  }

  /// Ajusta el conteo físico en góndola vía PATCH /api/v1/tienda/inventario/:sku
  Future<StoreActionResult> adjustStoreCount(
    String sku,
    int stockActual, {
    String? sucursalId,
    String? observacion,
  }) async {
    final effectiveBranch = sucursalId ?? _sucursalId;
    try {
      final uri = Uri.parse('$baseUrl/tienda/inventario/${Uri.encodeComponent(sku)}');
      final payload = <String, Object>{
        'stock_actual': stockActual,
        if (effectiveBranch != null && effectiveBranch.isNotEmpty) 'sucursal_id': effectiveBranch,
        if (observacion != null && observacion.isNotEmpty) 'observacion': observacion,
      };
      final response = await _client
          .patch(
            uri,
            headers: buildHeaders(),
            body: json.encode(payload),
          )
          .timeout(requestTimeout);

      final data = _decodeJsonMap(response.body);
      if (response.statusCode == 200) {
        return StoreActionResult(success: true, updatedStock: stockActual);
      }
      if (response.statusCode == 401) {
        clearSession();
        return const StoreActionResult(
          success: false,
          requiresAuth: true,
          message: 'Sesión expirada. Inicia sesión para confirmar conteos físicos.',
        );
      }
      if (response.statusCode == 403) {
        return StoreActionResult(
          success: false,
          requiresAuth: true,
          message: _extractErrorMessage(
            data,
            'Permisos insuficientes para ajustar stock en esta sucursal.',
          ),
        );
      }
      return StoreActionResult(
        success: false,
        message: _extractErrorMessage(data, 'Error al confirmar conteo (HTTP ${response.statusCode}).'),
      );
    } catch (_) {
      return const StoreActionResult(
        success: false,
        message: 'Sin conexión al servidor. El conteo no fue guardado.',
      );
    }
  }
}
