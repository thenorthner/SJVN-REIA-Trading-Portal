*----------------------------------------------------------------------*
* ZREIA_BAPI_HTTP: REST wrapper for the REIA portal's FI postings.
*
* ICF node /sap/bc/zreia_bapi, handler = this class.
*   GET  .../Ping
*   POST .../AccDocumentPost[?simulate=X]   BAPI_ACC_DOCUMENT_POST
*   POST .../Clearing                       POSTING_INTERFACE_CLEARING (FB05)
*   POST .../Reverse                        BAPI_ACC_DOCUMENT_REV_POST (FB08)
*   POST .../ResetClearing                  POSTING_INTERFACE_RESET_CLEAR (FBRA), then FB08
*   GET  .../DocByRef?COMP_CODE=&REF_DOC_NO=&FISC_YEAR=
*
* JSON keys are the BAPI structure field names (BAPIACHE09, BAPIACGL09,
* BAPIACAP09, BAPIACAR09, BAPIACWT09, BAPIACCR09). The answer is always
* JSON: { OBJ_TYPE, OBJ_KEY, OBJ_SYS, RETURN[] }. Any RETURN line of type
* E or A means nothing was posted.
*
* A reference (BKPF-XBLNR) already posted and not reversed is never
* posted again: the answer is that document with a W line.
*
* Reverse and ResetClearing answer with the reversal document in OBJ_KEY.
* A document already reversed (BKPF-STBLG filled) is not sent to SAP
* again: the answer is that reversal with a W line.
*----------------------------------------------------------------------*
CLASS zreia_bapi_http DEFINITION
  PUBLIC
  FINAL
  CREATE PUBLIC .

  PUBLIC SECTION.

    INTERFACES if_http_extension .

    TYPES:
      BEGIN OF ty_ret,
        type      TYPE bapi_mtype,
        id        TYPE symsgid,
        number    TYPE symsgno,
        message   TYPE bapi_msg,
        parameter TYPE bapi_param,
        row       TYPE bapi_line,
        field     TYPE bapi_fld,
      END OF ty_ret .
    TYPES:
      tt_ret TYPE STANDARD TABLE OF ty_ret WITH DEFAULT KEY .
    TYPES:
      BEGIN OF ty_answer,
        obj_type TYPE awtyp,
        obj_key  TYPE awkey,
        obj_sys  TYPE awsys,
        return   TYPE tt_ret,
      END OF ty_answer .
    TYPES:
      tt_gl TYPE STANDARD TABLE OF bapiacgl09 WITH DEFAULT KEY .
    TYPES:
      tt_ap TYPE STANDARD TABLE OF bapiacap09 WITH DEFAULT KEY .
    TYPES:
      tt_ar TYPE STANDARD TABLE OF bapiacar09 WITH DEFAULT KEY .
    TYPES:
      tt_wt TYPE STANDARD TABLE OF bapiacwt09 WITH DEFAULT KEY .
    TYPES:
      tt_cr TYPE STANDARD TABLE OF bapiaccr09 WITH DEFAULT KEY .
    TYPES:
      BEGIN OF ty_post,
        documentheader    TYPE bapiache09,
        accountgl         TYPE tt_gl,
        accountpayable    TYPE tt_ap,
        accountreceivable TYPE tt_ar,
        accountwt         TYPE tt_wt,
        currencyamount    TYPE tt_cr,
      END OF ty_post .
    TYPES:
      BEGIN OF ty_clr_doc,
        comp_code  TYPE bukrs,
        doc_no     TYPE belnr_d,
        fisc_year  TYPE gjahr,
        amt_doccur TYPE bapidoccur,
      END OF ty_clr_doc .
    TYPES:
      tt_clr_doc TYPE STANDARD TABLE OF ty_clr_doc WITH DEFAULT KEY .
    TYPES:
      BEGIN OF ty_new_item,
        itemno_acc TYPE posnr_acc,
        amt_doccur TYPE bapidoccur,
        currency   TYPE waers,
        item_text  TYPE sgtxt,
      END OF ty_new_item .
    TYPES:
      BEGIN OF ty_clear,
        documentheader    TYPE bapiache09,
        account_type      TYPE koart,
        account           TYPE char10,
        clearing          TYPE tt_clr_doc,
        new_item          TYPE ty_new_item,
        accountpayable    TYPE tt_ap,
        accountreceivable TYPE tt_ar,
        currencyamount    TYPE tt_cr,
      END OF ty_clear .
    TYPES:
      BEGIN OF ty_rev,
        comp_code TYPE bukrs,
        doc_no    TYPE belnr_d,
        fisc_year TYPE gjahr,
        reason    TYPE stgrd,
        username  TYPE usnam,
      END OF ty_rev .
    TYPES:
      BEGIN OF ty_reset,
        comp_code    TYPE bukrs,
        clear_doc_no TYPE belnr_d,
        fisc_year    TYPE gjahr,
        reason       TYPE stgrd,
        mode         TYPE char10,
        username     TYPE usnam,
      END OF ty_reset .
    TYPES:
      BEGIN OF ty_doc,
        obj_key  TYPE awkey,
        belnr    TYPE belnr_d,
        bukrs    TYPE bukrs,
        gjahr    TYPE gjahr,
        blart    TYPE blart,
        budat    TYPE char8,
        xblnr    TYPE xblnr1,
        stblg    TYPE stblg,
        reversed TYPE abap_bool,
      END OF ty_doc .
    TYPES:
      tt_doc TYPE STANDARD TABLE OF ty_doc WITH DEFAULT KEY .
    TYPES:
      BEGIN OF ty_docs,
        documents TYPE tt_doc,
      END OF ty_docs .

    CLASS-METHODS post_document
      IMPORTING
        !is_req          TYPE ty_post
        !iv_simulate     TYPE abap_bool DEFAULT abap_false
      RETURNING
        VALUE(rs_answer) TYPE ty_answer .
    CLASS-METHODS clear_documents
      IMPORTING
        !is_req          TYPE ty_clear
      RETURNING
        VALUE(rs_answer) TYPE ty_answer .
    CLASS-METHODS reverse_document
      IMPORTING
        !is_req          TYPE ty_rev
      RETURNING
        VALUE(rs_answer) TYPE ty_answer .
    CLASS-METHODS reset_clearing
      IMPORTING
        !is_req          TYPE ty_reset
      RETURNING
        VALUE(rs_answer) TYPE ty_answer .
    CLASS-METHODS doc_by_ref
      IMPORTING
        !iv_bukrs      TYPE bukrs
        !iv_xblnr      TYPE xblnr1
        !iv_gjahr      TYPE gjahr OPTIONAL
      RETURNING
        VALUE(rs_docs) TYPE ty_docs .

  PROTECTED SECTION.
  PRIVATE SECTION.

    CONSTANTS c_lock_name TYPE tabname VALUE 'ZREIA_BAPI_LOCK' ##NO_TEXT.

    CLASS-METHODS do_post
      IMPORTING
        !is_req          TYPE ty_post
        !iv_simulate     TYPE abap_bool
      RETURNING
        VALUE(rs_answer) TYPE ty_answer .
    CLASS-METHODS do_clear
      IMPORTING
        !is_req          TYPE ty_clear
      RETURNING
        VALUE(rs_answer) TYPE ty_answer .
    CLASS-METHODS do_reverse
      IMPORTING
        !iv_bukrs        TYPE bukrs
        !iv_belnr        TYPE belnr_d
        !iv_gjahr        TYPE gjahr
        !iv_stgrd        TYPE stgrd
        !iv_user         TYPE usnam
      RETURNING
        VALUE(rs_answer) TYPE ty_answer .
    CLASS-METHODS do_reset_clear
      IMPORTING
        !iv_bukrs        TYPE bukrs
        !iv_augbl        TYPE belnr_d
        !iv_gjahr        TYPE gjahr
      RETURNING
        VALUE(rs_answer) TYPE ty_answer .
    CLASS-METHODS already_reversed
      IMPORTING
        !iv_bukrs        TYPE bukrs
        !iv_belnr        TYPE belnr_d
        !iv_gjahr        TYPE gjahr
        !iv_nothing      TYPE csequence DEFAULT 'nothing reversed'
      RETURNING
        VALUE(rs_answer) TYPE ty_answer .
    CLASS-METHODS reversed_as
      IMPORTING
        !iv_bukrs        TYPE bukrs
        !iv_belnr        TYPE belnr_d
        !iv_gjahr        TYPE gjahr
        !iv_sap_text     TYPE csequence
        !iv_none_text    TYPE csequence
      CHANGING
        !cs_answer       TYPE ty_answer .
    CLASS-METHODS line
      IMPORTING
        !iv_type       TYPE bapi_mtype
        !iv_message    TYPE csequence
        !iv_id         TYPE symsgid OPTIONAL
        !iv_number     TYPE symsgno OPTIONAL
      RETURNING
        VALUE(rs_line) TYPE ty_ret .
    CLASS-METHODS has_error
      IMPORTING
        !it_ret        TYPE tt_ret
      RETURNING
        VALUE(rv_error) TYPE abap_bool .
    CLASS-METHODS alpha
      CHANGING
        !cv_value TYPE char10 .
    CLASS-METHODS obj_key
      IMPORTING
        !iv_belnr     TYPE belnr_d
        !iv_bukrs     TYPE bukrs
        !iv_gjahr     TYPE gjahr
      RETURNING
        VALUE(rv_key) TYPE awkey .
    CLASS-METHODS already_posted
      IMPORTING
        !iv_bukrs        TYPE bukrs
        !iv_xblnr        TYPE xblnr1
        !iv_blart        TYPE blart
        !iv_gjahr        TYPE gjahr
      RETURNING
        VALUE(rs_answer) TYPE ty_answer .
    CLASS-METHODS lock_ref
      IMPORTING
        !iv_bukrs      TYPE bukrs
        !iv_xblnr      TYPE xblnr1
      RETURNING
        VALUE(rv_ok)   TYPE abap_bool .
    CLASS-METHODS unlock_ref
      IMPORTING
        !iv_bukrs TYPE bukrs
        !iv_xblnr TYPE xblnr1 .
    CLASS-METHODS ext_date
      IMPORTING
        !iv_date       TYPE d
      RETURNING
        VALUE(rv_text) TYPE bdc_fval .
    CLASS-METHODS ext_amount
      IMPORTING
        !iv_amount     TYPE wrbtr
        !iv_waers      TYPE waers
      RETURNING
        VALUE(rv_text) TYPE bdc_fval .
    CLASS-METHODS reply
      IMPORTING
        !io_server TYPE REF TO if_http_server
        !iv_status TYPE i
        !iv_json   TYPE string .
ENDCLASS.



CLASS zreia_bapi_http IMPLEMENTATION.


  METHOD if_http_extension~handle_request.
    DATA: lv_path   TYPE string,
          lv_method TYPE string,
          lv_op     TYPE string,
          lv_body   TYPE string,
          lv_json   TYPE string,
          lv_text   TYPE string,
          lv_sim    TYPE string,
          lt_seg    TYPE STANDARD TABLE OF string,
          ls_post   TYPE ty_post,
          ls_clear  TYPE ty_clear,
          ls_rev    TYPE ty_rev,
          ls_reset  TYPE ty_reset,
          ls_answer TYPE ty_answer,
          ls_docs   TYPE ty_docs,
          lv_bukrs  TYPE bukrs,
          lv_xblnr  TYPE xblnr1,
          lv_gjahr  TYPE gjahr,
          lx_root   TYPE REF TO cx_root.
    DATA: BEGIN OF ls_keys,
            comp_code    TYPE string,
            doc_no       TYPE string,
            clear_doc_no TYPE string,
            fisc_year    TYPE string,
          END OF ls_keys.

    if_http_extension~flow_rc = if_http_extension=>co_flow_ok.

    lv_path   = server->request->get_header_field( '~path_info' ).
    lv_method = server->request->get_header_field( '~request_method' ).
    TRANSLATE lv_method TO UPPER CASE.
    SPLIT lv_path AT '/' INTO TABLE lt_seg.
    DELETE lt_seg WHERE table_line IS INITIAL.
    READ TABLE lt_seg INTO lv_op INDEX lines( lt_seg ).
    TRANSLATE lv_op TO UPPER CASE.

    TRY.
        CASE lv_op.

          WHEN 'PING'.
            CONCATENATE '{"OK":true,"SYSID":"' sy-sysid '","CLIENT":"' sy-mandt
                        '","USER":"' sy-uname '"}' INTO lv_json.
            reply( io_server = server iv_status = 200 iv_json = lv_json ).

          WHEN 'ACCDOCUMENTPOST' OR 'CLEARING'.
            IF lv_method <> 'POST'.
              APPEND line( iv_type = 'E' iv_message = 'Use POST' ) TO ls_answer-return.
              lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
              reply( io_server = server iv_status = 405 iv_json = lv_json ).
              RETURN.
            ENDIF.
            lv_body = server->request->get_cdata( ).
            IF lv_op = 'ACCDOCUMENTPOST'.
              /ui2/cl_json=>deserialize( EXPORTING json = lv_body pretty_name = /ui2/cl_json=>pretty_mode-none
                                         CHANGING data = ls_post ).
              IF ls_post-documentheader-comp_code IS INITIAL.
                APPEND line( iv_type = 'E' iv_message = 'No DOCUMENTHEADER with COMP_CODE in the request body; nothing posted' )
                  TO ls_answer-return.
                lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
                reply( io_server = server iv_status = 400 iv_json = lv_json ).
                RETURN.
              ENDIF.
              lv_sim = server->request->get_form_field( 'simulate' ).
              TRANSLATE lv_sim TO UPPER CASE.
              IF lv_sim = 'X' OR lv_sim = 'TRUE'.
                ls_answer = post_document( is_req = ls_post iv_simulate = abap_true ).
              ELSE.
                ls_answer = post_document( is_req = ls_post ).
              ENDIF.
            ELSE.
              /ui2/cl_json=>deserialize( EXPORTING json = lv_body pretty_name = /ui2/cl_json=>pretty_mode-none
                                         CHANGING data = ls_clear ).
              IF ls_clear-documentheader-comp_code IS INITIAL.
                APPEND line( iv_type = 'E' iv_message = 'No DOCUMENTHEADER with COMP_CODE in the request body; nothing posted' )
                  TO ls_answer-return.
                lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
                reply( io_server = server iv_status = 400 iv_json = lv_json ).
                RETURN.
              ENDIF.
              ls_answer = clear_documents( ls_clear ).
            ENDIF.
            lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
            reply( io_server = server iv_status = 200 iv_json = lv_json ).

          WHEN 'REVERSE' OR 'RESETCLEARING'.
            IF lv_method <> 'POST'.
              APPEND line( iv_type = 'E' iv_message = 'Use POST' ) TO ls_answer-return.
              lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
              reply( io_server = server iv_status = 405 iv_json = lv_json ).
              RETURN.
            ENDIF.
            lv_body = server->request->get_cdata( ).
            " The keys are read as text first: a fixed-length field would cut a long or
            " space-led value short, and a document number cut short names another document.
            /ui2/cl_json=>deserialize( EXPORTING json = lv_body pretty_name = /ui2/cl_json=>pretty_mode-none
                                       CHANGING data = ls_keys ).
            CONDENSE: ls_keys-comp_code, ls_keys-doc_no, ls_keys-clear_doc_no, ls_keys-fisc_year.
            IF strlen( ls_keys-comp_code ) > 4 OR strlen( ls_keys-doc_no ) > 10
               OR strlen( ls_keys-clear_doc_no ) > 10 OR strlen( ls_keys-fisc_year ) > 4.
              APPEND line( iv_type = 'E' iv_message = 'COMP_CODE (4), DOC_NO / CLEAR_DOC_NO (10) or FISC_YEAR (4) is too long; nothing sent to SAP' )
                TO ls_answer-return.
              lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
              reply( io_server = server iv_status = 400 iv_json = lv_json ).
              RETURN.
            ENDIF.
            IF lv_op = 'REVERSE'.
              /ui2/cl_json=>deserialize( EXPORTING json = lv_body pretty_name = /ui2/cl_json=>pretty_mode-none
                                         CHANGING data = ls_rev ).
              ls_rev-comp_code = ls_keys-comp_code.
              ls_rev-doc_no    = ls_keys-doc_no.
              ls_rev-fisc_year = ls_keys-fisc_year.
              IF ls_rev-comp_code IS INITIAL OR ls_rev-doc_no IS INITIAL OR ls_rev-fisc_year IS INITIAL.
                APPEND line( iv_type = 'E' iv_message = 'COMP_CODE, DOC_NO and FISC_YEAR are required; nothing reversed' )
                  TO ls_answer-return.
                lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
                reply( io_server = server iv_status = 400 iv_json = lv_json ).
                RETURN.
              ENDIF.
              ls_answer = reverse_document( ls_rev ).
            ELSE.
              /ui2/cl_json=>deserialize( EXPORTING json = lv_body pretty_name = /ui2/cl_json=>pretty_mode-none
                                         CHANGING data = ls_reset ).
              ls_reset-comp_code    = ls_keys-comp_code.
              ls_reset-clear_doc_no = ls_keys-clear_doc_no.
              ls_reset-fisc_year    = ls_keys-fisc_year.
              IF ls_reset-comp_code IS INITIAL OR ls_reset-clear_doc_no IS INITIAL OR ls_reset-fisc_year IS INITIAL.
                APPEND line( iv_type = 'E' iv_message = 'COMP_CODE, CLEAR_DOC_NO and FISC_YEAR are required; nothing reset' )
                  TO ls_answer-return.
                lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
                reply( io_server = server iv_status = 400 iv_json = lv_json ).
                RETURN.
              ENDIF.
              ls_answer = reset_clearing( ls_reset ).
            ENDIF.
            lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
            reply( io_server = server iv_status = 200 iv_json = lv_json ).

          WHEN 'DOCBYREF'.
            lv_bukrs = server->request->get_form_field( 'COMP_CODE' ).
            lv_xblnr = server->request->get_form_field( 'REF_DOC_NO' ).
            lv_gjahr = server->request->get_form_field( 'FISC_YEAR' ).
            ls_docs = doc_by_ref( iv_bukrs = lv_bukrs iv_xblnr = lv_xblnr iv_gjahr = lv_gjahr ).
            lv_json = /ui2/cl_json=>serialize( data = ls_docs pretty_name = /ui2/cl_json=>pretty_mode-none ).
            reply( io_server = server iv_status = 200 iv_json = lv_json ).

          WHEN OTHERS.
            CONCATENATE 'Unknown operation "' lv_op '". Use Ping, AccDocumentPost, Clearing, Reverse, ResetClearing or DocByRef' INTO lv_text.
            APPEND line( iv_type = 'E' iv_message = lv_text ) TO ls_answer-return.
            lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
            reply( io_server = server iv_status = 404 iv_json = lv_json ).
        ENDCASE.

      CATCH cx_root INTO lx_root.
        " Whether anything was posted is not known here: 500 tells the portal to hold the document.
        lv_text = lx_root->get_text( ).
        CLEAR ls_answer.
        APPEND line( iv_type = 'E' iv_message = lv_text ) TO ls_answer-return.
        lv_json = /ui2/cl_json=>serialize( data = ls_answer pretty_name = /ui2/cl_json=>pretty_mode-none ).
        reply( io_server = server iv_status = 500 iv_json = lv_json ).
    ENDTRY.
  ENDMETHOD.


  METHOD post_document.
    DATA: lv_xblnr TYPE xblnr1,
          lv_text  TYPE string.

    lv_xblnr = is_req-documentheader-ref_doc_no.
    TRANSLATE lv_xblnr TO UPPER CASE.
    IF is_req-documentheader-doc_type IS INITIAL OR lv_xblnr IS INITIAL.
      APPEND line( iv_type = 'E' iv_message = 'DOCUMENTHEADER needs COMP_CODE, DOC_TYPE and REF_DOC_NO; nothing posted' )
        TO rs_answer-return.
      RETURN.
    ENDIF.
    IF lock_ref( iv_bukrs = is_req-documentheader-comp_code iv_xblnr = lv_xblnr ) = abap_false.
      CONCATENATE 'Reference' lv_xblnr 'is being posted by another call right now; nothing posted by this call'
        INTO lv_text SEPARATED BY space.
      APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
      RETURN.
    ENDIF.
    rs_answer = do_post( is_req = is_req iv_simulate = iv_simulate ).
    unlock_ref( iv_bukrs = is_req-documentheader-comp_code iv_xblnr = lv_xblnr ).
  ENDMETHOD.


  METHOD do_post.
    DATA: ls_hdr     TYPE bapiache09,
          lt_gl      TYPE tt_gl,
          lt_ap      TYPE tt_ap,
          lt_ar      TYPE tt_ar,
          lt_wt      TYPE tt_wt,
          lt_cr      TYPE tt_cr,
          lt_bapiret TYPE STANDARD TABLE OF bapiret2,
          ls_bapiret TYPE bapiret2,
          ls_commit  TYPE bapiret2,
          ls_ret     TYPE ty_ret.
    FIELD-SYMBOLS: <gl> TYPE bapiacgl09,
                   <ap> TYPE bapiacap09,
                   <ar> TYPE bapiacar09.

    ls_hdr = is_req-documentheader.
    lt_gl  = is_req-accountgl.
    lt_ap  = is_req-accountpayable.
    lt_ar  = is_req-accountreceivable.
    lt_wt  = is_req-accountwt.
    lt_cr  = is_req-currencyamount.

    CLEAR: ls_hdr-obj_type, ls_hdr-obj_key, ls_hdr-obj_sys.
    TRANSLATE ls_hdr-ref_doc_no TO UPPER CASE.
    IF ls_hdr-username IS INITIAL.
      ls_hdr-username = sy-uname.
    ENDIF.
    LOOP AT lt_gl ASSIGNING <gl>.
      alpha( CHANGING cv_value = <gl>-gl_account ).
      alpha( CHANGING cv_value = <gl>-costcenter ).
      alpha( CHANGING cv_value = <gl>-profit_ctr ).
    ENDLOOP.
    LOOP AT lt_ap ASSIGNING <ap>.
      alpha( CHANGING cv_value = <ap>-vendor_no ).
      alpha( CHANGING cv_value = <ap>-profit_ctr ).
    ENDLOOP.
    LOOP AT lt_ar ASSIGNING <ar>.
      alpha( CHANGING cv_value = <ar>-customer ).
      alpha( CHANGING cv_value = <ar>-profit_ctr ).
    ENDLOOP.

    " Never twice: a re-sent reference answers with the document already there.
    rs_answer = already_posted( iv_bukrs = ls_hdr-comp_code iv_xblnr = ls_hdr-ref_doc_no
                                iv_blart = ls_hdr-doc_type  iv_gjahr = ls_hdr-fisc_year ).
    IF rs_answer-obj_key IS NOT INITIAL.
      RETURN.
    ENDIF.

    IF iv_simulate = abap_true.
      CALL FUNCTION 'BAPI_ACC_DOCUMENT_CHECK'
        EXPORTING
          documentheader    = ls_hdr
        TABLES
          accountgl         = lt_gl
          accountreceivable = lt_ar
          accountpayable    = lt_ap
          currencyamount    = lt_cr
          accountwt         = lt_wt
          return            = lt_bapiret.
      CALL FUNCTION 'BAPI_TRANSACTION_ROLLBACK'.
    ELSE.
      CALL FUNCTION 'BAPI_ACC_DOCUMENT_POST'
        EXPORTING
          documentheader    = ls_hdr
        IMPORTING
          obj_type          = rs_answer-obj_type
          obj_key           = rs_answer-obj_key
          obj_sys           = rs_answer-obj_sys
        TABLES
          accountgl         = lt_gl
          accountreceivable = lt_ar
          accountpayable    = lt_ap
          currencyamount    = lt_cr
          accountwt         = lt_wt
          return            = lt_bapiret.
    ENDIF.

    LOOP AT lt_bapiret INTO ls_bapiret.
      CLEAR ls_ret.
      ls_ret-type      = ls_bapiret-type.
      ls_ret-id        = ls_bapiret-id.
      ls_ret-number    = ls_bapiret-number.
      ls_ret-message   = ls_bapiret-message.
      ls_ret-parameter = ls_bapiret-parameter.
      ls_ret-row       = ls_bapiret-row.
      ls_ret-field     = ls_bapiret-field.
      APPEND ls_ret TO rs_answer-return.
    ENDLOOP.

    IF iv_simulate = abap_true.
      CLEAR: rs_answer-obj_type, rs_answer-obj_key, rs_answer-obj_sys.
      RETURN.
    ENDIF.

    IF has_error( rs_answer-return ) = abap_true.
      CALL FUNCTION 'BAPI_TRANSACTION_ROLLBACK'.
      CLEAR: rs_answer-obj_type, rs_answer-obj_key, rs_answer-obj_sys.
      RETURN.
    ENDIF.

    CALL FUNCTION 'BAPI_TRANSACTION_COMMIT'
      EXPORTING
        wait   = 'X'
      IMPORTING
        return = ls_commit.
    IF ls_commit-type = 'E' OR ls_commit-type = 'A'.
      CLEAR ls_ret.
      ls_ret-type    = ls_commit-type.
      ls_ret-id      = ls_commit-id.
      ls_ret-number  = ls_commit-number.
      ls_ret-message = ls_commit-message.
      APPEND ls_ret TO rs_answer-return.
    ENDIF.
  ENDMETHOD.


  METHOD clear_documents.
    DATA: lv_xblnr TYPE xblnr1,
          lv_text  TYPE string.

    lv_xblnr = is_req-documentheader-ref_doc_no.
    TRANSLATE lv_xblnr TO UPPER CASE.
    IF lv_xblnr IS INITIAL.
      APPEND line( iv_type = 'E' iv_message = 'DOCUMENTHEADER needs REF_DOC_NO; nothing posted' ) TO rs_answer-return.
      RETURN.
    ENDIF.
    IF lock_ref( iv_bukrs = is_req-documentheader-comp_code iv_xblnr = lv_xblnr ) = abap_false.
      CONCATENATE 'Reference' lv_xblnr 'is being posted by another call right now; nothing posted by this call'
        INTO lv_text SEPARATED BY space.
      APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
      RETURN.
    ENDIF.
    rs_answer = do_clear( is_req ).
    unlock_ref( iv_bukrs = is_req-documentheader-comp_code iv_xblnr = lv_xblnr ).
  ENDMETHOD.


  METHOD do_clear.
    TYPES: BEGIN OF ty_open,
             shkzg TYPE shkzg,
             wrbtr TYPE wrbtr,
           END OF ty_open.
    DATA: ls_hdr     TYPE bapiache09,
          lv_koart   TYPE koart,
          lv_acct    TYPE char10,
          lv_blart   TYPE blart,
          lv_waers   TYPE waers,
          ls_clr     TYPE ty_clr_doc,
          lv_bukrs   TYPE bukrs,
          lt_open    TYPE STANDARD TABLE OF ty_open,
          ls_open    TYPE ty_open,
          lv_doc_sum TYPE wrbtr,
          lv_total   TYPE wrbtr,
          lv_want    TYPE wrbtr,
          lv_new     TYPE wrbtr,
          lv_abs     TYPE wrbtr,
          lv_other   TYPE i,
          lv_bschl   TYPE bschl,
          lv_amt_c   TYPE c LENGTH 20,
          lv_amt_c2  TYPE c LENGTH 20,
          lv_text    TYPE string,
          ls_ap      TYPE bapiacap09,
          ls_ar      TYPE bapiacar09,
          lt_ftpost  TYPE STANDARD TABLE OF ftpost,
          ls_ftpost  TYPE ftpost,
          lt_ftclear TYPE STANDARD TABLE OF ftclear,
          ls_ftclear TYPE ftclear,
          lt_blntab  TYPE STANDARD TABLE OF blntab,
          ls_blntab  TYPE blntab,
          lt_fttax   TYPE STANDARD TABLE OF fttax,
          lv_msgid   TYPE sy-msgid,
          lv_msgno   TYPE sy-msgno,
          lv_msgty   TYPE sy-msgty,
          lv_msgv1   TYPE sy-msgv1,
          lv_msgv2   TYPE sy-msgv2,
          lv_msgv3   TYPE sy-msgv3,
          lv_msgv4   TYPE sy-msgv4,
          lv_subrc   TYPE sy-subrc,
          lv_belnr   TYPE belnr_d,
          lv_gjahr   TYPE gjahr,
          lv_fval    TYPE bdc_fval.

    ls_hdr = is_req-documentheader.
    TRANSLATE ls_hdr-ref_doc_no TO UPPER CASE.
    lv_blart = ls_hdr-doc_type.
    IF lv_blart IS INITIAL.
      lv_blart = 'AB'.
    ENDIF.
    lv_koart = is_req-account_type.
    IF lv_koart IS INITIAL.
      lv_koart = 'K'.
    ENDIF.
    lv_acct = is_req-account.
    alpha( CHANGING cv_value = lv_acct ).
    lv_waers = is_req-new_item-currency.
    IF lv_waers IS INITIAL.
      lv_waers = 'INR'.
    ENDIF.

    IF lv_koart <> 'K' AND lv_koart <> 'D'.
      APPEND line( iv_type = 'E' iv_message = 'ACCOUNT_TYPE must be K (vendor) or D (customer); nothing posted' )
        TO rs_answer-return.
      RETURN.
    ENDIF.
    IF lv_acct IS INITIAL OR is_req-clearing IS INITIAL.
      APPEND line( iv_type = 'E' iv_message = 'ACCOUNT and CLEARING are required; nothing posted' ) TO rs_answer-return.
      RETURN.
    ENDIF.

    rs_answer = already_posted( iv_bukrs = ls_hdr-comp_code iv_xblnr = ls_hdr-ref_doc_no
                                iv_blart = lv_blart         iv_gjahr = ls_hdr-fisc_year ).
    IF rs_answer-obj_key IS NOT INITIAL.
      RETURN.
    ENDIF.

    " The open items must be exactly what the portal says they are.
    LOOP AT is_req-clearing INTO ls_clr.
      lv_bukrs = ls_clr-comp_code.
      IF lv_bukrs IS INITIAL.
        lv_bukrs = ls_hdr-comp_code.
      ENDIF.
      lv_belnr = ls_clr-doc_no.
      CALL FUNCTION 'CONVERSION_EXIT_ALPHA_INPUT'
        EXPORTING
          input  = lv_belnr
        IMPORTING
          output = lv_belnr.
      CLEAR: lt_open, lv_doc_sum, lv_other.
      IF lv_koart = 'K'.
        SELECT shkzg wrbtr FROM bsik INTO TABLE lt_open
          WHERE bukrs = lv_bukrs AND lifnr = lv_acct AND belnr = lv_belnr AND gjahr = ls_clr-fisc_year.
        SELECT COUNT(*) FROM bsik INTO lv_other
          WHERE bukrs = lv_bukrs AND lifnr = lv_acct AND belnr = lv_belnr AND gjahr <> ls_clr-fisc_year.
      ELSE.
        SELECT shkzg wrbtr FROM bsid INTO TABLE lt_open
          WHERE bukrs = lv_bukrs AND kunnr = lv_acct AND belnr = lv_belnr AND gjahr = ls_clr-fisc_year.
        SELECT COUNT(*) FROM bsid INTO lv_other
          WHERE bukrs = lv_bukrs AND kunnr = lv_acct AND belnr = lv_belnr AND gjahr <> ls_clr-fisc_year.
      ENDIF.
      IF lt_open IS INITIAL.
        CONCATENATE 'Document' lv_belnr lv_bukrs ls_clr-fisc_year 'is not an open item of account' lv_acct
                    '; nothing posted' INTO lv_text SEPARATED BY space.
        APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
        RETURN.
      ENDIF.
      IF lv_other > 0.
        CONCATENATE 'Document number' lv_belnr 'is also open in another fiscal year for account' lv_acct
                    '; clear it in FB05 by hand. Nothing posted' INTO lv_text SEPARATED BY space.
        APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
        RETURN.
      ENDIF.
      LOOP AT lt_open INTO ls_open.
        IF ls_open-shkzg = 'H'.
          lv_doc_sum = lv_doc_sum - ls_open-wrbtr.
        ELSE.
          lv_doc_sum = lv_doc_sum + ls_open-wrbtr.
        ENDIF.
      ENDLOOP.
      lv_abs  = abs( lv_doc_sum ).
      lv_want = abs( ls_clr-amt_doccur ).
      IF lv_abs <> lv_want.
        WRITE lv_abs  TO lv_amt_c  CURRENCY lv_waers NO-GROUPING.
        WRITE lv_want TO lv_amt_c2 CURRENCY lv_waers NO-GROUPING.
        CONDENSE: lv_amt_c, lv_amt_c2.
        CONCATENATE 'Document' lv_belnr 'is open for' lv_amt_c 'in SAP, not' lv_amt_c2
                    '; nothing posted' INTO lv_text SEPARATED BY space.
        APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
        RETURN.
      ENDIF.
      lv_total = lv_total + lv_doc_sum.

      CLEAR ls_ftclear.
      ls_ftclear-agkoa  = lv_koart.
      ls_ftclear-agkon  = lv_acct.
      ls_ftclear-agbuk  = lv_bukrs.
      ls_ftclear-xnops  = 'X'.
      ls_ftclear-selfd  = 'BELNR'.
      ls_ftclear-selvon = lv_belnr.
      APPEND ls_ftclear TO lt_ftclear.
    ENDLOOP.

    " What stays open must be what the cleared items leave: same sign, same amount.
    lv_new = is_req-new_item-amt_doccur.
    IF lv_new <> lv_total.
      WRITE lv_total TO lv_amt_c  CURRENCY lv_waers NO-GROUPING.
      WRITE lv_new   TO lv_amt_c2 CURRENCY lv_waers NO-GROUPING.
      CONDENSE: lv_amt_c, lv_amt_c2.
      CONCATENATE 'The cleared items net to' lv_amt_c 'but NEW_ITEM is' lv_amt_c2
                  '; nothing posted' INTO lv_text SEPARATED BY space.
      APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
      RETURN.
    ENDIF.

    " Header (FB05 takes screen values in the user's own date and amount format).
    DEFINE add_ft.
      CLEAR ls_ftpost.
      ls_ftpost-stype = &1.
      ls_ftpost-count = &2.
      ls_ftpost-fnam  = &3.
      ls_ftpost-fval  = &4.
      APPEND ls_ftpost TO lt_ftpost.
    END-OF-DEFINITION.

    lv_fval = ext_date( ls_hdr-doc_date ).
    add_ft 'K' 1 'BKPF-BLDAT' lv_fval.
    lv_fval = ext_date( ls_hdr-pstng_date ).
    add_ft 'K' 1 'BKPF-BUDAT' lv_fval.
    add_ft 'K' 1 'BKPF-BLART' lv_blart.
    add_ft 'K' 1 'BKPF-BUKRS' ls_hdr-comp_code.
    add_ft 'K' 1 'BKPF-WAERS' lv_waers.
    add_ft 'K' 1 'BKPF-XBLNR' ls_hdr-ref_doc_no.
    IF ls_hdr-header_txt IS NOT INITIAL.
      add_ft 'K' 1 'BKPF-BKTXT' ls_hdr-header_txt.
    ENDIF.

    IF lv_new <> 0.
      IF lv_koart = 'K'.
        IF lv_new < 0. lv_bschl = '31'. ELSE. lv_bschl = '21'. ENDIF.
        READ TABLE is_req-accountpayable INTO ls_ap INDEX 1.
      ELSE.
        IF lv_new > 0. lv_bschl = '01'. ELSE. lv_bschl = '11'. ENDIF.
        READ TABLE is_req-accountreceivable INTO ls_ar INDEX 1.
      ENDIF.
      lv_abs = abs( lv_new ).
      add_ft 'P' 1 'RF05A-NEWBS' lv_bschl.
      add_ft 'P' 1 'RF05A-NEWKO' lv_acct.
      lv_fval = ext_amount( iv_amount = lv_abs iv_waers = lv_waers ).
      add_ft 'P' 1 'BSEG-WRBTR' lv_fval.
      IF is_req-new_item-item_text IS NOT INITIAL.
        add_ft 'P' 1 'BSEG-SGTXT' is_req-new_item-item_text.
      ENDIF.
      IF lv_koart = 'K'.
        IF ls_ap-alloc_nmbr IS NOT INITIAL.
          add_ft 'P' 1 'BSEG-ZUONR' ls_ap-alloc_nmbr.
        ENDIF.
        IF ls_ap-businessplace IS NOT INITIAL.
          add_ft 'P' 1 'BSEG-BUPLA' ls_ap-businessplace.
        ENDIF.
        IF ls_ap-sectioncode IS NOT INITIAL.
          add_ft 'P' 1 'BSEG-SECCO' ls_ap-sectioncode.
        ENDIF.
        " No BSEG-PRCTR: FB05's vendor line screen (SAPMF05A 0302) has no such field.
      ELSEIF ls_ar-alloc_nmbr IS NOT INITIAL.
        add_ft 'P' 1 'BSEG-ZUONR' ls_ar-alloc_nmbr.
      ENDIF.
    ENDIF.

    CALL FUNCTION 'POSTING_INTERFACE_START'
      EXPORTING
        i_function         = 'C'
        i_mode             = 'N'
        i_update           = 'S'
        i_user             = sy-uname
      EXCEPTIONS
        client_incorrect   = 1
        function_invalid   = 2
        group_name_missing = 3
        mode_invalid       = 4
        update_invalid     = 5
        user_invalid       = 6
        OTHERS             = 7.
    IF sy-subrc <> 0.
      MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_text.
      CONCATENATE 'POSTING_INTERFACE_START failed:' lv_text '; nothing posted' INTO lv_text SEPARATED BY space.
      APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
      RETURN.
    ENDIF.

    CALL FUNCTION 'POSTING_INTERFACE_CLEARING'
      EXPORTING
        i_auglv                    = 'UMBUCHNG'
        i_tcode                    = 'FB05'
        i_sgfunct                  = 'C'
      IMPORTING
        e_msgid                    = lv_msgid
        e_msgno                    = lv_msgno
        e_msgty                    = lv_msgty
        e_msgv1                    = lv_msgv1
        e_msgv2                    = lv_msgv2
        e_msgv3                    = lv_msgv3
        e_msgv4                    = lv_msgv4
        e_subrc                    = lv_subrc
      TABLES
        t_blntab                   = lt_blntab
        t_ftclear                  = lt_ftclear
        t_ftpost                   = lt_ftpost
        t_fttax                    = lt_fttax
      EXCEPTIONS
        clearing_procedure_invalid = 1
        clearing_procedure_missing = 2
        table_t041a_empty          = 3
        transaction_code_invalid   = 4
        amount_format_error        = 5
        too_many_line_items        = 6
        company_code_invalid       = 7
        screen_not_found           = 8
        no_authorization           = 9
        OTHERS                     = 10.
    IF sy-subrc <> 0.
      lv_msgid = sy-msgid. lv_msgno = sy-msgno. lv_msgty = 'E'.
      lv_msgv1 = sy-msgv1. lv_msgv2 = sy-msgv2. lv_msgv3 = sy-msgv3. lv_msgv4 = sy-msgv4.
    ENDIF.

    CALL FUNCTION 'POSTING_INTERFACE_END'
      EXCEPTIONS
        session_not_processable = 1
        OTHERS                  = 2.

    IF lv_msgid IS NOT INITIAL.
      MESSAGE ID lv_msgid TYPE 'S' NUMBER lv_msgno WITH lv_msgv1 lv_msgv2 lv_msgv3 lv_msgv4 INTO lv_text.
    ENDIF.

    " Only SAP's own answer names the new document: the loop above left the last
    " cleared document in these variables.
    CLEAR: lv_belnr, lv_bukrs, lv_gjahr.
    READ TABLE lt_blntab INTO ls_blntab INDEX 1.
    IF sy-subrc = 0 AND ls_blntab-belnr IS NOT INITIAL.
      lv_belnr = ls_blntab-belnr.
      lv_bukrs = ls_blntab-bukrs.
      lv_gjahr = ls_blntab-gjahr.
    ELSEIF lv_msgid = 'F5' AND lv_msgno = '312'.
      lv_belnr = lv_msgv1.
      lv_bukrs = lv_msgv2.
      lv_gjahr = ls_hdr-fisc_year.
    ENDIF.

    IF lv_belnr IS INITIAL OR lv_msgty = 'E' OR lv_msgty = 'A'.
      IF lv_text IS INITIAL.
        lv_text = 'FB05 posted nothing and gave no message'.
      ENDIF.
      APPEND line( iv_type = 'E' iv_message = lv_text iv_id = lv_msgid iv_number = lv_msgno ) TO rs_answer-return.
      RETURN.
    ENDIF.

    IF lv_bukrs IS INITIAL.
      lv_bukrs = ls_hdr-comp_code.
    ENDIF.
    IF lv_gjahr IS INITIAL.
      SELECT SINGLE gjahr FROM bkpf INTO lv_gjahr WHERE bukrs = lv_bukrs AND belnr = lv_belnr AND xblnr = ls_hdr-ref_doc_no.
    ENDIF.
    IF lv_gjahr IS INITIAL.
      " A document SAP did not number in BKPF under this reference is not taken as posted.
      CONCATENATE 'FB05 answered' lv_text 'but no document' lv_belnr 'with reference' ls_hdr-ref_doc_no
                  'is in BKPF; check FB03 before sending again' INTO lv_text SEPARATED BY space.
      APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
      RETURN.
    ENDIF.
    rs_answer-obj_type = 'BKPF'.
    rs_answer-obj_key  = obj_key( iv_belnr = lv_belnr iv_bukrs = lv_bukrs iv_gjahr = lv_gjahr ).
    CONCATENATE sy-sysid 'CLNT' sy-mandt INTO rs_answer-obj_sys.
    IF lv_text IS INITIAL.
      CONCATENATE 'Document' lv_belnr 'posted in company code' lv_bukrs INTO lv_text SEPARATED BY space.
    ENDIF.
    APPEND line( iv_type = 'S' iv_message = lv_text iv_id = lv_msgid iv_number = lv_msgno ) TO rs_answer-return.
  ENDMETHOD.


  METHOD reverse_document.
    DATA: lv_belnr TYPE belnr_d,
          lv_stgrd TYPE stgrd,
          lv_user  TYPE usnam,
          lv_lock  TYPE xblnr1,
          lv_text  TYPE string.

    lv_belnr = is_req-doc_no.
    alpha( CHANGING cv_value = lv_belnr ).
    lv_stgrd = is_req-reason.
    IF lv_stgrd IS INITIAL.
      lv_stgrd = '01'.
    ENDIF.
    lv_user = is_req-username.
    IF lv_user IS INITIAL.
      lv_user = sy-uname.
    ENDIF.

    " Missing, or reversed already: answered without calling SAP.
    rs_answer = already_reversed( iv_bukrs = is_req-comp_code iv_belnr = lv_belnr iv_gjahr = is_req-fisc_year ).
    IF rs_answer-return IS NOT INITIAL.
      RETURN.
    ENDIF.

    CONCATENATE 'R' lv_belnr is_req-fisc_year INTO lv_lock.
    IF lock_ref( iv_bukrs = is_req-comp_code iv_xblnr = lv_lock ) = abap_false.
      CONCATENATE 'Document' lv_belnr 'is being reversed by another call right now; nothing reversed by this call'
        INTO lv_text SEPARATED BY space.
      APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
      RETURN.
    ENDIF.
    " Again under the lock: a call that held it may have reversed the document meanwhile.
    rs_answer = already_reversed( iv_bukrs = is_req-comp_code iv_belnr = lv_belnr iv_gjahr = is_req-fisc_year ).
    IF rs_answer-return IS NOT INITIAL.
      unlock_ref( iv_bukrs = is_req-comp_code iv_xblnr = lv_lock ).
      RETURN.
    ENDIF.
    rs_answer = do_reverse( iv_bukrs = is_req-comp_code iv_belnr = lv_belnr iv_gjahr = is_req-fisc_year
                            iv_stgrd = lv_stgrd         iv_user  = lv_user ).
    unlock_ref( iv_bukrs = is_req-comp_code iv_xblnr = lv_lock ).
  ENDMETHOD.


  METHOD reset_clearing.
    DATA: lv_augbl TYPE belnr_d,
          lv_lock  TYPE xblnr1,
          lv_text  TYPE string.

    " MODE and REASON are not used: the clearing is reset, then reversed with reason 01.
    lv_augbl = is_req-clear_doc_no.
    alpha( CHANGING cv_value = lv_augbl ).

    rs_answer = already_reversed( iv_bukrs = is_req-comp_code iv_belnr = lv_augbl iv_gjahr = is_req-fisc_year
                                  iv_nothing = 'nothing reset' ).
    IF rs_answer-return IS NOT INITIAL.
      RETURN.
    ENDIF.

    CONCATENATE 'R' lv_augbl is_req-fisc_year INTO lv_lock.
    IF lock_ref( iv_bukrs = is_req-comp_code iv_xblnr = lv_lock ) = abap_false.
      CONCATENATE 'Clearing' lv_augbl 'is being reset by another call right now; nothing reset by this call'
        INTO lv_text SEPARATED BY space.
      APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
      RETURN.
    ENDIF.
    " Again under the lock: a call that held it may have reset the clearing meanwhile.
    rs_answer = already_reversed( iv_bukrs = is_req-comp_code iv_belnr = lv_augbl iv_gjahr = is_req-fisc_year
                                  iv_nothing = 'nothing reset' ).
    IF rs_answer-return IS NOT INITIAL.
      unlock_ref( iv_bukrs = is_req-comp_code iv_xblnr = lv_lock ).
      RETURN.
    ENDIF.
    rs_answer = do_reset_clear( iv_bukrs = is_req-comp_code iv_augbl = lv_augbl iv_gjahr = is_req-fisc_year ).
    unlock_ref( iv_bukrs = is_req-comp_code iv_xblnr = lv_lock ).
  ENDMETHOD.


  METHOD do_reverse.
    DATA: ls_rev     TYPE bapiacrev,
          lt_bapiret TYPE STANDARD TABLE OF bapiret2,
          ls_bapiret TYPE bapiret2,
          ls_commit  TYPE bapiret2,
          ls_ret     TYPE ty_ret,
          lv_awtyp   TYPE awtyp,
          lv_awkey   TYPE awkey,
          lv_awsys   TYPE awsys,
          lt_blntab  TYPE STANDARD TABLE OF blntab,
          lv_msgid   TYPE sy-msgid,
          lv_msgno   TYPE sy-msgno,
          lv_msgty   TYPE sy-msgty,
          lv_msgv1   TYPE sy-msgv1,
          lv_msgv2   TYPE sy-msgv2,
          lv_msgv3   TYPE sy-msgv3,
          lv_msgv4   TYPE sy-msgv4,
          lv_subrc   TYPE sy-subrc,
          lv_text    TYPE string,
          lv_none    TYPE string.

    SELECT SINGLE awtyp awkey awsys FROM bkpf INTO (lv_awtyp, lv_awkey, lv_awsys)
      WHERE bukrs = iv_bukrs AND belnr = iv_belnr AND gjahr = iv_gjahr.

    IF lv_awtyp = 'BKPFF'.
      " Posted by AccDocumentPost: the SAP team's FB08 through the BAPI (workbook, 9-Dec-2026).
      " No posting date or period: SAP takes the original's.
      ls_rev-obj_type   = lv_awtyp.
      ls_rev-obj_key    = lv_awkey.
      ls_rev-obj_key_r  = lv_awkey.
      ls_rev-obj_sys    = lv_awsys.
      ls_rev-comp_code  = iv_bukrs.
      ls_rev-reason_rev = iv_stgrd.
      ls_rev-username   = iv_user.
      CALL FUNCTION 'BAPI_ACC_DOCUMENT_REV_POST'
        EXPORTING
          reversal = ls_rev
          bus_act  = 'RFBU'
        TABLES
          return   = lt_bapiret.
      LOOP AT lt_bapiret INTO ls_bapiret.
        CLEAR ls_ret.
        ls_ret-type      = ls_bapiret-type.
        ls_ret-id        = ls_bapiret-id.
        ls_ret-number    = ls_bapiret-number.
        ls_ret-message   = ls_bapiret-message.
        ls_ret-parameter = ls_bapiret-parameter.
        ls_ret-row       = ls_bapiret-row.
        ls_ret-field     = ls_bapiret-field.
        APPEND ls_ret TO rs_answer-return.
      ENDLOOP.
      IF has_error( rs_answer-return ) = abap_true.
        CALL FUNCTION 'BAPI_TRANSACTION_ROLLBACK'.
        RETURN.
      ENDIF.
      CALL FUNCTION 'BAPI_TRANSACTION_COMMIT'
        EXPORTING
          wait   = 'X'
        IMPORTING
          return = ls_commit.
      IF ls_commit-type = 'E' OR ls_commit-type = 'A'.
        APPEND line( iv_type = ls_commit-type iv_message = ls_commit-message
                     iv_id = ls_commit-id iv_number = ls_commit-number ) TO rs_answer-return.
        RETURN.
      ENDIF.
    ELSE.
      " Posted by hand (FB60 and the like): FB08 through the posting interface.
      CALL FUNCTION 'POSTING_INTERFACE_START'
        EXPORTING
          i_function         = 'C'
          i_mode             = 'N'
          i_update           = 'S'
          i_user             = sy-uname
        EXCEPTIONS
          client_incorrect   = 1
          function_invalid   = 2
          group_name_missing = 3
          mode_invalid       = 4
          update_invalid     = 5
          user_invalid       = 6
          OTHERS             = 7.
      IF sy-subrc <> 0.
        MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_text.
        CONCATENATE 'POSTING_INTERFACE_START failed:' lv_text '; nothing reversed' INTO lv_text SEPARATED BY space.
        APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
        RETURN.
      ENDIF.

      CALL FUNCTION 'POSTING_INTERFACE_REVERSE_DOC'
        EXPORTING
          i_belns                  = iv_belnr
          i_bukrs                  = iv_bukrs
          i_gjahs                  = iv_gjahr
          i_tcode                  = 'FB08'
          i_stgrd                  = iv_stgrd
        IMPORTING
          e_msgid                  = lv_msgid
          e_msgno                  = lv_msgno
          e_msgty                  = lv_msgty
          e_msgv1                  = lv_msgv1
          e_msgv2                  = lv_msgv2
          e_msgv3                  = lv_msgv3
          e_msgv4                  = lv_msgv4
          e_subrc                  = lv_subrc
        TABLES
          t_blntab                 = lt_blntab
        EXCEPTIONS
          transaction_code_invalid = 1
          no_authorization         = 2
          OTHERS                   = 3.
      IF sy-subrc <> 0.
        lv_msgid = sy-msgid. lv_msgno = sy-msgno. lv_msgty = 'E'.
        lv_msgv1 = sy-msgv1. lv_msgv2 = sy-msgv2. lv_msgv3 = sy-msgv3. lv_msgv4 = sy-msgv4.
      ENDIF.

      CALL FUNCTION 'POSTING_INTERFACE_END'
        EXCEPTIONS
          session_not_processable = 1
          OTHERS                  = 2.

      IF lv_msgid IS NOT INITIAL.
        MESSAGE ID lv_msgid TYPE 'S' NUMBER lv_msgno WITH lv_msgv1 lv_msgv2 lv_msgv3 lv_msgv4 INTO lv_text.
      ENDIF.
      IF lv_msgty = 'E' OR lv_msgty = 'A'.
        IF lv_text IS INITIAL.
          lv_text = 'FB08 refused the reversal and gave no message; nothing reversed'.
        ENDIF.
        APPEND line( iv_type = 'E' iv_message = lv_text iv_id = lv_msgid iv_number = lv_msgno ) TO rs_answer-return.
        RETURN.
      ENDIF.
    ENDIF.

    " BKPF-STBLG of the original is the truth, whatever the call answered.
    CONCATENATE 'SAP gave no reversal of' iv_belnr '/' iv_bukrs '/' iv_gjahr '; check FB03 before sending again'
      INTO lv_none SEPARATED BY space.
    reversed_as( EXPORTING iv_bukrs = iv_bukrs iv_belnr = iv_belnr iv_gjahr = iv_gjahr
                           iv_sap_text = lv_text iv_none_text = lv_none
                 CHANGING  cs_answer = rs_answer ).
  ENDMETHOD.


  METHOD do_reset_clear.
    DATA: lv_bukrs   TYPE bukrs,
          lv_tcode   TYPE tcode,
          lv_clears  TYPE abap_bool,
          lv_msgid   TYPE sy-msgid,
          lv_msgno   TYPE sy-msgno,
          lv_msgty   TYPE sy-msgty,
          lv_msgv1   TYPE sy-msgv1,
          lv_msgv2   TYPE sy-msgv2,
          lv_msgv3   TYPE sy-msgv3,
          lv_msgv4   TYPE sy-msgv4,
          lv_subrc   TYPE sy-subrc,
          lv_text    TYPE string,
          lv_reset   TYPE string.

    " FBRA's "reset and reverse" is a reset, then FB08 of the clearing document:
    " POSTING_INTERFACE_RESET_CLEAR only resets (EDQ 900, 10-Dec-2026). A clearing
    " reset earlier and not reversed clears nothing any more: only FB08 is left.
    SELECT SINGLE bukrs FROM bsak_view
      WHERE bukrs = @iv_bukrs AND augbl = @iv_augbl AND auggj = @iv_gjahr
      INTO @lv_bukrs.
    IF sy-subrc <> 0.
      SELECT SINGLE bukrs FROM bsad_view
        WHERE bukrs = @iv_bukrs AND augbl = @iv_augbl AND auggj = @iv_gjahr
        INTO @lv_bukrs.
    ENDIF.
    IF sy-subrc <> 0.
      SELECT SINGLE bukrs FROM bsas_view
        WHERE bukrs = @iv_bukrs AND augbl = @iv_augbl AND auggj = @iv_gjahr
        INTO @lv_bukrs.
    ENDIF.
    IF sy-subrc = 0.
      lv_clears = abap_true.
    ENDIF.

    IF lv_clears = abap_false.
      " Nothing to reset: FB08 alone, but only for a clearing document, never a bill.
      SELECT SINGLE tcode FROM bkpf INTO lv_tcode
        WHERE bukrs = iv_bukrs AND belnr = iv_augbl AND gjahr = iv_gjahr.
      IF lv_tcode <> 'FB05'.
        CONCATENATE 'Document' iv_augbl '/' iv_bukrs '/' iv_gjahr 'clears nothing and was not posted by FB05;'
                    'nothing reset or reversed. Use Reverse for it' INTO lv_text SEPARATED BY space.
        APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
        RETURN.
      ENDIF.
      CONCATENATE 'Clearing' iv_augbl 'was already reset' INTO lv_reset SEPARATED BY space.
    ELSE.
      " The SAP team's FBRA sequence (workbook, 9-Dec-2026). RESET_CLEAR has no user
      " field: it runs under the wrapper's login, like FB05.
      CALL FUNCTION 'POSTING_INTERFACE_START'
        EXPORTING
          i_function         = 'C'
          i_mode             = 'N'
          i_update           = 'S'
          i_user             = sy-uname
        EXCEPTIONS
          client_incorrect   = 1
          function_invalid   = 2
          group_name_missing = 3
          mode_invalid       = 4
          update_invalid     = 5
          user_invalid       = 6
          OTHERS             = 7.
      IF sy-subrc <> 0.
        MESSAGE ID sy-msgid TYPE 'S' NUMBER sy-msgno WITH sy-msgv1 sy-msgv2 sy-msgv3 sy-msgv4 INTO lv_text.
        CONCATENATE 'POSTING_INTERFACE_START failed:' lv_text '; nothing reset' INTO lv_text SEPARATED BY space.
        APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
        RETURN.
      ENDIF.

      CALL FUNCTION 'POSTING_INTERFACE_RESET_CLEAR'
        EXPORTING
          i_augbl                  = iv_augbl
          i_bukrs                  = iv_bukrs
          i_gjahr                  = iv_gjahr
          i_tcode                  = 'FBRA'
        IMPORTING
          e_msgid                  = lv_msgid
          e_msgno                  = lv_msgno
          e_msgty                  = lv_msgty
          e_msgv1                  = lv_msgv1
          e_msgv2                  = lv_msgv2
          e_msgv3                  = lv_msgv3
          e_msgv4                  = lv_msgv4
          e_subrc                  = lv_subrc
        EXCEPTIONS
          transaction_code_invalid = 1
          no_authorization         = 2
          OTHERS                   = 3.
      IF sy-subrc <> 0.
        lv_msgid = sy-msgid. lv_msgno = sy-msgno. lv_msgty = 'E'.
        lv_msgv1 = sy-msgv1. lv_msgv2 = sy-msgv2. lv_msgv3 = sy-msgv3. lv_msgv4 = sy-msgv4.
      ENDIF.

      CALL FUNCTION 'POSTING_INTERFACE_END'
        EXCEPTIONS
          session_not_processable = 1
          OTHERS                  = 2.

      IF lv_msgid IS NOT INITIAL.
        MESSAGE ID lv_msgid TYPE 'S' NUMBER lv_msgno WITH lv_msgv1 lv_msgv2 lv_msgv3 lv_msgv4 INTO lv_text.
      ENDIF.
      IF lv_msgty = 'E' OR lv_msgty = 'A'.
        IF lv_text IS INITIAL.
          lv_text = 'FBRA refused the reset and gave no message; nothing reset'.
        ENDIF.
        APPEND line( iv_type = 'E' iv_message = lv_text iv_id = lv_msgid iv_number = lv_msgno ) TO rs_answer-return.
        RETURN.
      ENDIF.
      CONCATENATE 'Clearing' iv_augbl 'reset' INTO lv_reset SEPARATED BY space.
      IF lv_text IS NOT INITIAL.
        CONCATENATE lv_reset '(SAP:' lv_text ')' INTO lv_reset SEPARATED BY space.
      ENDIF.
    ENDIF.

    " Then the clearing document itself: FB08, reason 01, no posting date.
    rs_answer = do_reverse( iv_bukrs = iv_bukrs iv_belnr = iv_augbl iv_gjahr = iv_gjahr
                            iv_stgrd = '01'     iv_user  = sy-uname ).
    IF has_error( rs_answer-return ) = abap_true.
      CONCATENATE lv_reset '- reset done, not reversed; send again' INTO lv_text SEPARATED BY space.
      INSERT line( iv_type = 'E' iv_message = lv_text ) INTO rs_answer-return INDEX 1.
      RETURN.
    ENDIF.
    APPEND line( iv_type = 'S' iv_message = lv_reset ) TO rs_answer-return.
  ENDMETHOD.


  METHOD already_reversed.
    DATA: lv_stblg TYPE stblg,
          lv_stjah TYPE stjah,
          lv_text  TYPE string.

    SELECT SINGLE stblg stjah FROM bkpf INTO (lv_stblg, lv_stjah)
      WHERE bukrs = iv_bukrs AND belnr = iv_belnr AND gjahr = iv_gjahr.
    IF sy-subrc <> 0.
      CONCATENATE 'Document' iv_belnr '/' iv_bukrs '/' iv_gjahr 'not found;' iv_nothing
        INTO lv_text SEPARATED BY space.
      APPEND line( iv_type = 'E' iv_message = lv_text ) TO rs_answer-return.
      RETURN.
    ENDIF.
    IF lv_stblg IS INITIAL.
      RETURN.
    ENDIF.
    rs_answer-obj_type = 'BKPF'.
    rs_answer-obj_key  = obj_key( iv_belnr = lv_stblg iv_bukrs = iv_bukrs iv_gjahr = lv_stjah ).
    CONCATENATE sy-sysid 'CLNT' sy-mandt INTO rs_answer-obj_sys.
    CONCATENATE 'Already reversed as' lv_stblg '/' iv_bukrs '/' lv_stjah INTO lv_text SEPARATED BY space.
    APPEND line( iv_type = 'W' iv_message = lv_text ) TO rs_answer-return.
  ENDMETHOD.


  METHOD reversed_as.
    DATA: lv_stblg TYPE stblg,
          lv_stjah TYPE stjah,
          lv_text  TYPE string.

    SELECT SINGLE stblg stjah FROM bkpf INTO (lv_stblg, lv_stjah)
      WHERE bukrs = iv_bukrs AND belnr = iv_belnr AND gjahr = iv_gjahr.
    IF lv_stblg IS INITIAL.
      APPEND line( iv_type = 'E' iv_message = iv_none_text ) TO cs_answer-return.
      RETURN.
    ENDIF.
    cs_answer-obj_type = 'BKPF'.
    cs_answer-obj_key  = obj_key( iv_belnr = lv_stblg iv_bukrs = iv_bukrs iv_gjahr = lv_stjah ).
    CONCATENATE sy-sysid 'CLNT' sy-mandt INTO cs_answer-obj_sys.
    CONCATENATE iv_belnr '/' iv_bukrs '/' iv_gjahr 'reversed as' lv_stblg '/' iv_bukrs '/' lv_stjah
      INTO lv_text SEPARATED BY space.
    IF iv_sap_text IS NOT INITIAL.
      CONCATENATE lv_text '(SAP:' iv_sap_text ')' INTO lv_text SEPARATED BY space.
    ENDIF.
    INSERT line( iv_type = 'S' iv_message = lv_text ) INTO cs_answer-return INDEX 1.
  ENDMETHOD.


  METHOD doc_by_ref.
    TYPES: BEGIN OF ty_bkpf,
             bukrs TYPE bukrs,
             belnr TYPE belnr_d,
             gjahr TYPE gjahr,
             blart TYPE blart,
             budat TYPE budat,
             xblnr TYPE xblnr1,
             stblg TYPE stblg,
           END OF ty_bkpf.
    DATA: lt_bkpf  TYPE STANDARD TABLE OF ty_bkpf,
          ls_bkpf  TYPE ty_bkpf,
          ls_doc   TYPE ty_doc,
          lv_xblnr TYPE xblnr1.

    lv_xblnr = iv_xblnr.
    TRANSLATE lv_xblnr TO UPPER CASE.
    IF iv_bukrs IS INITIAL OR lv_xblnr IS INITIAL.
      RETURN.
    ENDIF.
    IF iv_gjahr IS INITIAL.
      SELECT bukrs belnr gjahr blart budat xblnr stblg FROM bkpf INTO TABLE lt_bkpf
        WHERE bukrs = iv_bukrs AND xblnr = lv_xblnr.
    ELSE.
      SELECT bukrs belnr gjahr blart budat xblnr stblg FROM bkpf INTO TABLE lt_bkpf
        WHERE bukrs = iv_bukrs AND xblnr = lv_xblnr AND gjahr = iv_gjahr.
    ENDIF.
    SORT lt_bkpf BY gjahr belnr.
    LOOP AT lt_bkpf INTO ls_bkpf.
      CLEAR ls_doc.
      ls_doc-obj_key = obj_key( iv_belnr = ls_bkpf-belnr iv_bukrs = ls_bkpf-bukrs iv_gjahr = ls_bkpf-gjahr ).
      ls_doc-belnr   = ls_bkpf-belnr.
      ls_doc-bukrs   = ls_bkpf-bukrs.
      ls_doc-gjahr   = ls_bkpf-gjahr.
      ls_doc-blart   = ls_bkpf-blart.
      ls_doc-budat   = ls_bkpf-budat.
      ls_doc-xblnr   = ls_bkpf-xblnr.
      ls_doc-stblg   = ls_bkpf-stblg.
      IF ls_bkpf-stblg IS NOT INITIAL.
        ls_doc-reversed = abap_true.
      ENDIF.
      APPEND ls_doc TO rs_docs-documents.
    ENDLOOP.
  ENDMETHOD.


  METHOD already_posted.
    DATA: lv_belnr TYPE belnr_d,
          lv_gjahr TYPE gjahr,
          lv_text  TYPE string.

    IF iv_gjahr IS INITIAL.
      SELECT belnr gjahr FROM bkpf INTO (lv_belnr, lv_gjahr) UP TO 1 ROWS
        WHERE bukrs = iv_bukrs AND xblnr = iv_xblnr AND blart = iv_blart AND stblg = space.
      ENDSELECT.
    ELSE.
      SELECT belnr gjahr FROM bkpf INTO (lv_belnr, lv_gjahr) UP TO 1 ROWS
        WHERE bukrs = iv_bukrs AND xblnr = iv_xblnr AND blart = iv_blart AND gjahr = iv_gjahr AND stblg = space.
      ENDSELECT.
    ENDIF.
    IF lv_belnr IS INITIAL.
      RETURN.
    ENDIF.
    rs_answer-obj_type = 'BKPFF'.
    rs_answer-obj_key  = obj_key( iv_belnr = lv_belnr iv_bukrs = iv_bukrs iv_gjahr = lv_gjahr ).
    CONCATENATE sy-sysid 'CLNT' sy-mandt INTO rs_answer-obj_sys.
    CONCATENATE 'Already posted as' lv_belnr '/' iv_bukrs '/' lv_gjahr 'for reference' iv_xblnr
      INTO lv_text SEPARATED BY space.
    APPEND line( iv_type = 'W' iv_message = lv_text ) TO rs_answer-return.
  ENDMETHOD.


  METHOD lock_ref.
    DATA lv_key TYPE rstable-varkey.

    CONCATENATE sy-mandt iv_bukrs iv_xblnr INTO lv_key RESPECTING BLANKS.
    CALL FUNCTION 'ENQUEUE_E_TABLE'
      EXPORTING
        mode_rstable   = 'E'
        tabname        = c_lock_name
        varkey         = lv_key
        _scope         = '1'
        _wait          = 'X'
      EXCEPTIONS
        foreign_lock   = 1
        system_failure = 2
        OTHERS         = 3.
    IF sy-subrc = 0.
      rv_ok = abap_true.
    ENDIF.
  ENDMETHOD.


  METHOD unlock_ref.
    DATA lv_key TYPE rstable-varkey.

    CONCATENATE sy-mandt iv_bukrs iv_xblnr INTO lv_key RESPECTING BLANKS.
    CALL FUNCTION 'DEQUEUE_E_TABLE'
      EXPORTING
        mode_rstable = 'E'
        tabname      = c_lock_name
        varkey       = lv_key
        _scope       = '1'.
  ENDMETHOD.


  METHOD line.
    rs_line-type    = iv_type.
    rs_line-message = iv_message.
    rs_line-id      = iv_id.
    rs_line-number  = iv_number.
  ENDMETHOD.


  METHOD has_error.
    READ TABLE it_ret TRANSPORTING NO FIELDS WITH KEY type = 'E'.
    IF sy-subrc = 0.
      rv_error = abap_true.
      RETURN.
    ENDIF.
    READ TABLE it_ret TRANSPORTING NO FIELDS WITH KEY type = 'A'.
    IF sy-subrc = 0.
      rv_error = abap_true.
    ENDIF.
  ENDMETHOD.


  METHOD alpha.
    IF cv_value IS INITIAL.
      RETURN.
    ENDIF.
    CALL FUNCTION 'CONVERSION_EXIT_ALPHA_INPUT'
      EXPORTING
        input  = cv_value
      IMPORTING
        output = cv_value.
  ENDMETHOD.


  METHOD obj_key.
    CONCATENATE iv_belnr iv_bukrs iv_gjahr INTO rv_key RESPECTING BLANKS.
  ENDMETHOD.


  METHOD ext_date.
    DATA lv_c TYPE c LENGTH 10.
    WRITE iv_date TO lv_c.
    rv_text = lv_c.
  ENDMETHOD.


  METHOD ext_amount.
    DATA lv_c TYPE c LENGTH 20.
    WRITE iv_amount TO lv_c CURRENCY iv_waers NO-GROUPING.
    CONDENSE lv_c NO-GAPS.
    rv_text = lv_c.
  ENDMETHOD.


  METHOD reply.
    io_server->response->set_status( code = iv_status reason = '' ).
    io_server->response->set_header_field( name = 'Content-Type' value = 'application/json; charset=utf-8' ).
    io_server->response->set_cdata( iv_json ).
  ENDMETHOD.
ENDCLASS.
