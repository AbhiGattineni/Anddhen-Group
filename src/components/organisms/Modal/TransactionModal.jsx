import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { auth } from 'src/services/Authentication/firebase';
import { useMutation, useQuery, useQueryClient } from 'react-query';
import PropTypes from 'prop-types';
import { useUpdateData } from 'src/react-query/useFetchApis';
import { fetchData, addData } from 'src/react-query/useApis';
import { capitalizeName } from '../Utils';
import { Autocomplete, TextField } from '@mui/material';
import { Modal, Button } from 'react-bootstrap';
import 'bootstrap/dist/css/bootstrap.min.css';
import useGetSubsidiaries from 'src/react-query/useGetSubsidiaries';

export const TransactionModal = ({
  editTransaction,
  setEditTransaction,
  prefill = null,
  setPrefill,
  showModal,
  setShowModal,
}) => {
  const queryClient = useQueryClient();
  const [formData, setFormData] = useState({
    receiver_name: '',
    sender_name: '',
    amount: '',
    transaction_datetime: '',
    transaction_type: '',
    payment_type: '',
    subsidiary: '',
    currency: '',
    description: '',
    sender_name_public: false,
    receiver_name_public: false,
  });
  const [linkedEmployeeUid, setLinkedEmployeeUid] = useState('');

  const [fieldErrors, setFieldErrors] = useState({});
  // Only philanthropy (APS) rows are listed publicly on /aps.
  const isAps = String(formData.subsidiary || '').toUpperCase() === 'APS';
  const [disableButton, setDisableButton] = useState(true);

  // Fetch all transactions to get existing names. Goes through the connector's
  // fetchData (Firebase or Django, whichever is active) instead of hitting
  // REACT_APP_API_BASE_URL directly, and shares the 'transactions' query key
  // with the Transaction list page so both stay in sync.
  const { data: transactions = [] } = useQuery('transactions', () => fetchData('/transactions/'));

  // Fetch subsidiaries from backend
  const { data: subsidiariesData, isLoading: isSubsidiariesLoading } = useGetSubsidiaries();

  // Original subsidiaries kept as a baseline so the dropdown never goes empty.
  // Firestore entries (from ManageSubsidiariesModal) are merged on top; any
  // hardcoded entry whose subName already exists in Firestore is replaced by
  // the managed version.
  const baseSubsidiaries = [
    { subName: 'AMS', id: 'ams' },
    { subName: 'ACS', id: 'acs' },
    { subName: 'ASS', id: 'ass' },
    { subName: 'APS', id: 'aps' },
    { subName: 'ATI', id: 'ati' },
  ];

  const firestoreActive =
    !isSubsidiariesLoading && Array.isArray(subsidiariesData)
      ? subsidiariesData.filter(
          sub => sub.active === true || sub.active === 'Yes' || sub.active === 'true'
        )
      : [];

  const managedKeys = new Set(firestoreActive.map(s => s.subName));
  const availableSubsidiaries = [
    ...firestoreActive,
    ...baseSubsidiaries.filter(s => !managedKeys.has(s.subName)),
  ];

  // Extract unique sender and receiver names
  const { senderNames, receiverNames } = useMemo(() => {
    const senders = new Set();
    const receivers = new Set();

    transactions.forEach(tx => {
      if (tx.sender_name) senders.add(tx.sender_name);
      if (tx.receiver_name) receivers.add(tx.receiver_name);
    });

    return {
      senderNames: Array.from(senders).sort(),
      receiverNames: Array.from(receivers).sort(),
    };
  }, [transactions]);

  useEffect(() => {
    if (editTransaction) {
      const formattedDate = new Date(editTransaction.transaction_datetime)
        .toISOString()
        .slice(0, 16);

      setLinkedEmployeeUid(editTransaction.employee_uid || '');
      setFormData({
        receiver_name: editTransaction.receiver_name || '',
        sender_name: editTransaction.sender_name || '',
        amount:
          parseFloat(editTransaction.credited_amount || 0) +
          parseFloat(editTransaction.debited_amount || 0),
        transaction_datetime: formattedDate || '',
        transaction_type: editTransaction.transaction_type || '',
        payment_type: editTransaction.payment_type || '',
        subsidiary: editTransaction.subsidiary || '',
        currency: editTransaction.currency || '',
        description: editTransaction.description || '',
        sender_name_public: editTransaction.sender_name_public === true,
        receiver_name_public: editTransaction.receiver_name_public === true,
      });
    } else if (prefill) {
      const now = new Date();
      const localIso = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 16);
      setLinkedEmployeeUid(prefill.employee_uid || '');
      setFormData({
        receiver_name: prefill.receiver_name || '',
        sender_name: prefill.sender_name || 'Anddhen Group',
        amount: prefill.amount != null ? String(prefill.amount) : '',
        transaction_datetime: prefill.transaction_datetime || localIso,
        transaction_type: prefill.transaction_type || 'debit',
        payment_type: prefill.payment_type || 'UPI',
        subsidiary: prefill.subsidiary || 'ACS',
        currency: prefill.currency || 'INR',
        description: prefill.description || '',
        sender_name_public: false,
        receiver_name_public: false,
      });
    }
  }, [editTransaction, prefill]);

  const resetForm = () => {
    setLinkedEmployeeUid('');
    setFormData({
      receiver_name: '',
      sender_name: '',
      amount: '',
      transaction_datetime: '',
      transaction_type: '',
      payment_type: '',
      subsidiary: '',
      currency: '',
      description: '',
      sender_name_public: false,
      receiver_name_public: false,
    });
    setFieldErrors({});
  };

  const handleChange = (field, value) => {
    if (field === 'amount') {
      const numValue = parseFloat(value);
      if (value && numValue <= 0) {
        handleFieldError('amount', 'Amount must be greater than 0');
        setFormData(prev => ({ ...prev, [field]: value }));
        return;
      }
      handleFieldError('amount', null);
    }
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  const handleFieldError = (fieldName, error) => {
    setFieldErrors(prevErrors => ({
      ...prevErrors,
      [fieldName]: error,
    }));
  };

  const { mutate: createTransaction, isLoading } = useMutation(
    formData => addData('/transactions/create/', formData),
    {
      onSuccess: () => {
        queryClient.invalidateQueries('transactions');
        toggleModal();
      },
      onError: error => {
        console.error('An error occurred:', error);
      },
    }
  );

  const { mutate: updateCollege, isLoading: isUpdating } = useUpdateData(
    'transactions',
    `/transactions/${editTransaction?.id}/update/`
  );

  const handleEdit = async e => {
    e.preventDefault();
    try {
      const submitData = {
        ...editTransaction,
        ...formData,
        sender_name_public: isAps && formData.sender_name_public,
        receiver_name_public: isAps && formData.receiver_name_public,
      };

      let amount = parseFloat(formData.amount).toFixed(2);

      if (formData.transaction_type === 'credit') {
        submitData.credited_amount = parseFloat(amount);
        submitData.debited_amount = 0;
      } else if (formData.transaction_type === 'debit') {
        submitData.debited_amount = parseFloat(amount);
        submitData.credited_amount = 0;
      }
      await updateCollege(submitData, {
        onSuccess: () => {
          queryClient.invalidateQueries('transactions');
          toggleModal();
        },
        onError: error => {
          console.error('An error occurred:', error);
        },
      });
    } catch (error) {
      console.error('Update error:', error.message);
    }
  };

  const handleSubmit = e => {
    e.preventDefault();
    let upload_data = {
      accountant_id: auth.currentUser.uid,
      accountant_name: capitalizeName(auth.currentUser.displayName),
      credited_amount: 0.0,
      currency: formData.currency,
      debited_amount: 0.0,
      description: formData.description,
      receiver_name: capitalizeName(formData.receiver_name),
      sender_name: capitalizeName(formData.sender_name),
      subsidiary: formData.subsidiary,
      transaction_datetime: formData.transaction_datetime,
      payment_type: formData.payment_type,
      transaction_type: formData.transaction_type,
      sender_name_public: isAps && formData.sender_name_public,
      receiver_name_public: isAps && formData.receiver_name_public,
      ...(linkedEmployeeUid ? { employee_uid: linkedEmployeeUid } : {}),
    };

    let amount = parseFloat(formData.amount).toFixed(2);

    if (formData.transaction_type === 'credit') {
      upload_data.credited_amount = parseFloat(amount);
    } else if (formData.transaction_type === 'debit') {
      upload_data.debited_amount = parseFloat(amount);
    }

    createTransaction(upload_data);
  };

  useEffect(() => {
    if (formData || fieldErrors) {
      const allFieldsFilled = Object.values(formData).every(value => value !== '');
      const hasErrors = Object.values(fieldErrors).some(error => error);
      setDisableButton(!allFieldsFilled || hasErrors);
    }
  }, [formData, fieldErrors]);

  const toggleModal = useCallback(() => {
    resetForm();
    setShowModal(false);
    setEditTransaction(null);
    if (setPrefill) setPrefill(null);
  }, [setShowModal, setEditTransaction, setPrefill]);

  return (
    <Modal
      show={showModal}
      onHide={toggleModal}
      centered
      backdrop="static"
      size="lg"
      style={{
        backdropFilter: 'blur(4px)',
      }}
    >
      <Modal.Header
        closeButton
        style={{
          background: 'linear-gradient(135deg, #f8fafc 0%, #f1f5f9 100%)',
          borderBottom: '2px solid #e2e8f0',
          padding: '20px 24px',
        }}
      >
        <Modal.Title
          style={{
            fontSize: '20px',
            fontWeight: '700',
            color: '#1e293b',
            letterSpacing: '-0.5px',
          }}
        >
          {editTransaction ? 'Edit' : 'Add'} Transaction
        </Modal.Title>
      </Modal.Header>

      <Modal.Body style={{ padding: '24px', backgroundColor: '#ffffff' }}>
        <form>
          <div className="row g-3">
            {/* Receiver Name */}
            <div className="col-md-6">
              <Autocomplete
                freeSolo
                options={receiverNames}
                value={formData.receiver_name}
                onChange={(event, newValue) => {
                  handleChange('receiver_name', newValue || '');
                }}
                onInputChange={(event, newInputValue) => {
                  handleChange('receiver_name', newInputValue);
                }}
                renderInput={params => (
                  <TextField
                    {...params}
                    label="Receiver Name"
                    placeholder="Type or select"
                    required
                    fullWidth
                    size="small"
                    error={!!fieldErrors.receiver_name}
                    helperText={fieldErrors.receiver_name}
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        borderRadius: '8px',
                        backgroundColor: '#ffffff',
                        '& fieldset': {
                          borderWidth: '2px',
                          borderColor: '#e2e8f0',
                        },
                        '&:hover fieldset': {
                          borderColor: '#cbd5e1',
                        },
                        '&.Mui-focused fieldset': {
                          borderColor: '#3b82f6',
                        },
                      },
                      '& .MuiInputLabel-root': {
                        fontSize: '14px',
                        fontWeight: '500',
                      },
                    }}
                  />
                )}
              />
            </div>

            {/* Sender Name */}
            <div className="col-md-6">
              <Autocomplete
                freeSolo
                options={senderNames}
                value={formData.sender_name}
                onChange={(event, newValue) => {
                  handleChange('sender_name', newValue || '');
                }}
                onInputChange={(event, newInputValue) => {
                  handleChange('sender_name', newInputValue);
                }}
                renderInput={params => (
                  <TextField
                    {...params}
                    label="Sender Name"
                    placeholder="Type or select"
                    required
                    fullWidth
                    size="small"
                    error={!!fieldErrors.sender_name}
                    helperText={fieldErrors.sender_name}
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        borderRadius: '8px',
                        backgroundColor: '#ffffff',
                        '& fieldset': {
                          borderWidth: '2px',
                          borderColor: '#e2e8f0',
                        },
                        '&:hover fieldset': {
                          borderColor: '#cbd5e1',
                        },
                        '&.Mui-focused fieldset': {
                          borderColor: '#3b82f6',
                        },
                      },
                      '& .MuiInputLabel-root': {
                        fontSize: '14px',
                        fontWeight: '500',
                      },
                    }}
                  />
                )}
              />
            </div>

            {/* Amount */}
            <div className="col-md-6">
              <TextField
                label="Amount"
                placeholder="Amount"
                type="number"
                required
                fullWidth
                size="small"
                value={formData.amount}
                onChange={e => handleChange('amount', e.target.value)}
                error={!!fieldErrors.amount}
                helperText={fieldErrors.amount}
                sx={{
                  '& .MuiOutlinedInput-root': {
                    borderRadius: '8px',
                    backgroundColor: '#ffffff',
                    '& fieldset': {
                      borderWidth: '2px',
                      borderColor: '#e2e8f0',
                    },
                    '&:hover fieldset': {
                      borderColor: '#cbd5e1',
                    },
                    '&.Mui-focused fieldset': {
                      borderColor: '#3b82f6',
                    },
                  },
                  '& .MuiInputLabel-root': {
                    fontSize: '14px',
                    fontWeight: '500',
                  },
                }}
              />
            </div>

            {/* Transaction Date & Time */}
            <div className="col-md-6">
              <TextField
                label="Transaction Date & Time"
                type="datetime-local"
                required
                fullWidth
                size="small"
                value={formData.transaction_datetime}
                onChange={e => handleChange('transaction_datetime', e.target.value)}
                InputLabelProps={{
                  shrink: true,
                }}
                sx={{
                  '& .MuiOutlinedInput-root': {
                    borderRadius: '8px',
                    backgroundColor: '#ffffff',
                    '& fieldset': {
                      borderWidth: '2px',
                      borderColor: '#e2e8f0',
                    },
                    '&:hover fieldset': {
                      borderColor: '#cbd5e1',
                    },
                    '&.Mui-focused fieldset': {
                      borderColor: '#3b82f6',
                    },
                  },
                  '& .MuiInputLabel-root': {
                    fontSize: '14px',
                    fontWeight: '500',
                  },
                }}
              />
            </div>

            {/* Credit/Debit */}
            <div className="col-md-6">
              <Autocomplete
                options={['Credit', 'Debit']}
                value={
                  formData.transaction_type
                    ? formData.transaction_type.charAt(0).toUpperCase() +
                      formData.transaction_type.slice(1)
                    : ''
                }
                onChange={(event, newValue) => {
                  handleChange('transaction_type', newValue ? newValue.toLowerCase() : '');
                }}
                renderInput={params => (
                  <TextField
                    {...params}
                    label="Credit/Debit"
                    placeholder="Select Credit or Debit"
                    required
                    fullWidth
                    size="small"
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        borderRadius: '8px',
                        backgroundColor: '#ffffff',
                        '& fieldset': {
                          borderWidth: '2px',
                          borderColor: '#e2e8f0',
                        },
                        '&:hover fieldset': {
                          borderColor: '#cbd5e1',
                        },
                        '&.Mui-focused fieldset': {
                          borderColor: '#3b82f6',
                        },
                      },
                      '& .MuiInputLabel-root': {
                        fontSize: '14px',
                        fontWeight: '500',
                      },
                    }}
                  />
                )}
              />
            </div>

            {/* Payment Type */}
            <div className="col-md-6">
              <Autocomplete
                options={['Cash', 'UPI', 'Bank Transfer']}
                value={
                  formData.payment_type
                    ? formData.payment_type
                        .split('_')
                        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
                        .join(' ')
                    : ''
                }
                onChange={(event, newValue) => {
                  handleChange(
                    'payment_type',
                    newValue ? newValue.toLowerCase().replace(' ', '_') : ''
                  );
                }}
                renderInput={params => (
                  <TextField
                    {...params}
                    label="Payment Type"
                    placeholder="Select Payment Type"
                    required
                    fullWidth
                    size="small"
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        borderRadius: '8px',
                        backgroundColor: '#ffffff',
                        '& fieldset': {
                          borderWidth: '2px',
                          borderColor: '#e2e8f0',
                        },
                        '&:hover fieldset': {
                          borderColor: '#cbd5e1',
                        },
                        '&.Mui-focused fieldset': {
                          borderColor: '#3b82f6',
                        },
                      },
                      '& .MuiInputLabel-root': {
                        fontSize: '14px',
                        fontWeight: '500',
                      },
                    }}
                  />
                )}
              />
            </div>

            {/* Subsidiary */}
            <div className="col-md-6">
              <Autocomplete
                options={availableSubsidiaries.map(sub => sub.subName)}
                value={formData.subsidiary}
                onChange={(event, newValue) => {
                  handleChange('subsidiary', newValue || '');
                }}
                disabled={isSubsidiariesLoading}
                renderInput={params => (
                  <TextField
                    {...params}
                    label="Subsidiary"
                    placeholder="Select Subsidiary"
                    required
                    fullWidth
                    size="small"
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        borderRadius: '8px',
                        backgroundColor: '#ffffff',
                        '& fieldset': {
                          borderWidth: '2px',
                          borderColor: '#e2e8f0',
                        },
                        '&:hover fieldset': {
                          borderColor: '#cbd5e1',
                        },
                        '&.Mui-focused fieldset': {
                          borderColor: '#3b82f6',
                        },
                      },
                      '& .MuiInputLabel-root': {
                        fontSize: '14px',
                        fontWeight: '500',
                      },
                    }}
                  />
                )}
              />
            </div>

            {/* Public name consent (APS only): names stay masked on the public
                /aps page unless the person agreed to be shown. */}
            {isAps && (
              <div className="col-12">
                <div
                  style={{
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    padding: '10px 14px',
                    background: '#f8fafc',
                  }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: 4 }}>
                    Show on the public Philanthropy page
                  </div>
                  <div style={{ fontSize: '12px', color: '#64748b', marginBottom: 6 }}>
                    Unchecked names appear masked (e.g. R**** K****). Full names are always visible
                    here.
                  </div>
                  <div className="form-check">
                    <input
                      id="tx-sender-public"
                      type="checkbox"
                      className="form-check-input"
                      checked={formData.sender_name_public}
                      onChange={e => handleChange('sender_name_public', e.target.checked)}
                    />
                    <label className="form-check-label" htmlFor="tx-sender-public">
                      Sender agreed to show their full name
                    </label>
                  </div>
                  <div className="form-check">
                    <input
                      id="tx-receiver-public"
                      type="checkbox"
                      className="form-check-input"
                      checked={formData.receiver_name_public}
                      onChange={e => handleChange('receiver_name_public', e.target.checked)}
                    />
                    <label className="form-check-label" htmlFor="tx-receiver-public">
                      Receiver agreed to show their full name
                    </label>
                  </div>
                </div>
              </div>
            )}

            {/* Currency */}
            <div className="col-md-6">
              <Autocomplete
                options={['INR']}
                value={formData.currency}
                onChange={(event, newValue) => {
                  handleChange('currency', newValue || '');
                }}
                renderInput={params => (
                  <TextField
                    {...params}
                    label="Currency"
                    placeholder="Select Currency"
                    required
                    fullWidth
                    size="small"
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        borderRadius: '8px',
                        backgroundColor: '#ffffff',
                        '& fieldset': {
                          borderWidth: '2px',
                          borderColor: '#e2e8f0',
                        },
                        '&:hover fieldset': {
                          borderColor: '#cbd5e1',
                        },
                        '&.Mui-focused fieldset': {
                          borderColor: '#3b82f6',
                        },
                      },
                      '& .MuiInputLabel-root': {
                        fontSize: '14px',
                        fontWeight: '500',
                      },
                    }}
                  />
                )}
              />
            </div>

            {/* Description */}
            <div className="col-12">
              <TextField
                label="Description"
                placeholder="Description"
                type="text"
                required
                fullWidth
                size="small"
                multiline
                rows={2}
                value={formData.description}
                onChange={e => handleChange('description', e.target.value)}
                sx={{
                  '& .MuiOutlinedInput-root': {
                    borderRadius: '8px',
                    backgroundColor: '#ffffff',
                    '& fieldset': {
                      borderWidth: '2px',
                      borderColor: '#e2e8f0',
                    },
                    '&:hover fieldset': {
                      borderColor: '#cbd5e1',
                    },
                    '&.Mui-focused fieldset': {
                      borderColor: '#3b82f6',
                    },
                  },
                  '& .MuiInputLabel-root': {
                    fontSize: '14px',
                    fontWeight: '500',
                  },
                }}
              />
            </div>
          </div>
        </form>
      </Modal.Body>

      <Modal.Footer
        style={{
          background: '#f8fafc',
          borderTop: '2px solid #e2e8f0',
          padding: '16px 24px',
          justifyContent: 'center',
        }}
      >
        {editTransaction ? (
          <Button
            variant="warning"
            onClick={handleEdit}
            disabled={disableButton || isUpdating}
            style={{
              padding: '12px 40px',
              fontSize: '15px',
              fontWeight: '600',
              borderRadius: '10px',
              background: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
              border: 'none',
              color: '#ffffff',
              boxShadow: disableButton ? 'none' : '0 4px 12px rgba(245, 158, 11, 0.3)',
              transition: 'all 0.3s ease',
            }}
          >
            {isUpdating ? 'Updating...' : 'Update Transaction'}
          </Button>
        ) : (
          <Button
            variant="primary"
            onClick={handleSubmit}
            disabled={disableButton || isLoading}
            style={{
              padding: '12px 40px',
              fontSize: '15px',
              fontWeight: '600',
              borderRadius: '10px',
              background: 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)',
              border: 'none',
              color: '#ffffff',
              boxShadow: disableButton ? 'none' : '0 4px 12px rgba(59, 130, 246, 0.3)',
              transition: 'all 0.3s ease',
            }}
          >
            {isLoading ? 'Submitting...' : 'Add Transaction'}
          </Button>
        )}
      </Modal.Footer>
    </Modal>
  );
};

TransactionModal.propTypes = {
  editTransaction: PropTypes.shape({
    accountant_id: PropTypes.string.isRequired,
    accountant_name: PropTypes.string.isRequired,
    credited_amount: PropTypes.string.isRequired,
    currency: PropTypes.string.isRequired,
    debited_amount: PropTypes.string.isRequired,
    description: PropTypes.string.isRequired,
    employee_uid: PropTypes.string,
    id: PropTypes.number.isRequired,
    payment_type: PropTypes.string.isRequired,
    receiver_id: PropTypes.string.isRequired,
    receiver_name: PropTypes.string.isRequired,
    receiver_name_public: PropTypes.bool,
    sender_id: PropTypes.string.isRequired,
    sender_name: PropTypes.string.isRequired,
    sender_name_public: PropTypes.bool,
    subsidiary: PropTypes.string.isRequired,
    transaction_datetime: PropTypes.string.isRequired,
    transaction_id: PropTypes.string.isRequired,
    transaction_type: PropTypes.string.isRequired,
    uploaded_datetime: PropTypes.string.isRequired,
  }),
  setEditTransaction: PropTypes.func.isRequired,
  prefill: PropTypes.object,
  setPrefill: PropTypes.func,
  showModal: PropTypes.bool.isRequired,
  setShowModal: PropTypes.func.isRequired,
};
